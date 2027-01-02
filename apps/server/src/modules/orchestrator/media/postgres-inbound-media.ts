import { Injectable } from '@nestjs/common';

import { Transcriber } from '../../../platform/ai/transcriber.js';
import { Clock } from '../../../platform/clock/clock.js';
import {
  MEDIA_TRANSFER_LIMIT_MS,
  PARALLEL_TRANSCRIPTIONS,
  TRANSCRIPTION_LIMIT_MS,
  VOICE_NOTE_LIMIT_SECONDS,
} from '../../../platform/config/limits.js';
import { Database } from '../../../platform/database/database.js';
import type {
  ExternalFailure,
  ExternalResult,
} from '../../../platform/external/external-result.js';
import { AppLogger } from '../../../platform/logging/app-logger.js';
import { SafeError } from '../../../platform/logging/safe-error.js';
import { Bucket } from '../../../platform/storage/bucket.js';
import { recordUsage } from '../../../platform/usage/record-usage.js';
import { AccessTokenVault } from '../../../platform/whatsapp/access-token-vault.js';
import { type MediaFile, WhatsAppClient } from '../../../platform/whatsapp/whatsapp-client.js';
import {
  type FileRequest,
  type ImageOutcome,
  InboundMedia,
  type MediaProblem,
  type VoiceNoteOutcome,
} from './inbound-media.js';
import { ParallelLimit } from './parallel-limit.js';
import { voiceNoteSeconds } from './voice-note-length.js';

/**
 * What is kept, and the extension of its file: the types that WhatsApp admits. Any other one is not,
 * because the panel opens the file with the type that it was saved with.
 */
const IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);
const AUDIO_TYPES = new Map([
  ['audio/ogg', 'ogg'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/aac', 'aac'],
  ['audio/amr', 'amr'],
]);

/** With less time than this, the answer would hardly arrive, and the next turn would pay again. */
const SHORTEST_TRANSCRIPTION_MS = 3_000;

/**
 * Meta does not accept our token, or what it may do: the file is still there, and sending it again
 * would not help (D-119).
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 */
const ACCESS_CODES = new Set(['0', '10', '190', '200', '131005', 'http_401', 'http_403']);

interface FileMessage {
  conversationId: string;
  mediaId: string;
  /** Of a voice note: null while nobody transcribed it. */
  text: string | null;
  sealedAccessToken: string | null;
}

/** The files come from Meta, go to the bucket, and a voice note leaves its text in its message. */
@Injectable()
export class PostgresInboundMedia extends InboundMedia {
  private readonly logger: AppLogger;
  /** Of this process. Each turn asks for all its notes at once. */
  private readonly transcriptions = new ParallelLimit(PARALLEL_TRANSCRIPTIONS);

  constructor(
    private readonly database: Database,
    private readonly whatsapp: WhatsAppClient,
    private readonly vault: AccessTokenVault,
    private readonly transcriber: Transcriber,
    private readonly bucket: Bucket,
    private readonly clock: Clock,
    logger: AppLogger,
  ) {
    super();
    this.logger = logger.for(PostgresInboundMedia.name);
  }

  async transcribe(request: FileRequest): Promise<VoiceNoteOutcome> {
    const message = await this.read(request, 'audio');
    if (message.text !== null) {
      return outcomeOf(message.text);
    }
    const downloaded = await this.download(request, message);
    if (!downloaded.ok) {
      return isTooLarge(downloaded.failure)
        ? { outcome: 'too_long' }
        : problemOf(downloaded.failure);
    }
    const file = downloaded.value;
    const seconds = voiceNoteSeconds(file.content);
    if (seconds !== null && seconds > VOICE_NOTE_LIMIT_SECONDS) {
      return { outcome: 'too_long' };
    }
    const [kept, text] = await Promise.all([
      this.keep(request, file, AUDIO_TYPES),
      // Without its length, nobody knows how much it would cost (D-117).
      seconds === null ? '' : this.hear(request, file),
    ]);
    if (text === null) {
      return { outcome: 'failed' };
    }
    // Without its file, a person reads what it says but cannot hear it.
    const mediaKey = kept.ok ? kept.value.key : null;
    const usage = { conversationId: message.conversationId, audioSeconds: seconds ?? 0 };
    return outcomeOf(await this.write(request, { text, mediaKey, usage }));
  }

  async keepImage(request: FileRequest): Promise<ImageOutcome> {
    const downloaded = await this.download(request, await this.read(request, 'image'));
    if (!downloaded.ok) {
      return problemOf(downloaded.failure);
    }
    if (!IMAGE_TYPES.has(typeOf(downloaded.value))) {
      return { outcome: 'missing' };
    }
    const kept = await this.keep(request, downloaded.value, IMAGE_TYPES);
    return kept.ok ? { outcome: 'kept', mediaKey: kept.value.key } : { outcome: 'failed' };
  }

  private async read(
    { restaurantId, messageId }: FileRequest,
    kind: 'audio' | 'image',
  ): Promise<FileMessage> {
    return this.database.withRestaurant(restaurantId, async ({ tx }) => {
      const message = await tx.message.findFirst({
        where: { restaurantId, id: messageId, author: 'customer', kind },
        select: { conversationId: true, text: true, whatsappMediaId: true },
      });
      if (!message?.whatsappMediaId) {
        throw new SafeError('Ese mensaje no tiene un archivo de ese tipo');
      }
      const { whatsappTokenEncrypted } = await tx.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { whatsappTokenEncrypted: true },
      });
      return {
        conversationId: message.conversationId,
        mediaId: message.whatsappMediaId,
        text: message.text,
        sealedAccessToken: whatsappTokenEncrypted,
      };
    });
  }

  private async download(
    request: FileRequest,
    { mediaId, sealedAccessToken }: FileMessage,
  ): Promise<ExternalResult<MediaFile>> {
    const accessToken = this.vault.open(request.restaurantId, sealedAccessToken);
    if (accessToken === undefined) {
      this.logger.error('No se puede pedir un archivo a Meta', {
        ...fieldsOf(request),
        reason: 'missing_access_token',
      });
      // Sending it again would not help the customer: a person has to know.
      return { ok: false, failure: { reason: 'unavailable' } };
    }
    const result = await this.whatsapp.downloadMedia({
      mediaId,
      accessToken,
      timeoutMs: request.deadline.remainingMs(MEDIA_TRANSFER_LIMIT_MS),
    });
    if (!result.ok) {
      this.logger.warn('Meta no entregó un archivo', {
        ...fieldsOf(request),
        reason: reasonOf(result.failure),
      });
    }
    return result;
  }

  /** The same file always goes to the same place, so repeating it replaces it. */
  private async keep(
    request: FileRequest,
    file: MediaFile,
    types: Map<string, string>,
  ): Promise<ExternalResult<{ key: string }>> {
    const contentType = typeOf(file);
    const extension = types.get(contentType);
    const result: ExternalResult<{ key: string }> =
      extension === undefined
        ? { ok: false, failure: { reason: 'rejected', code: 'unsupported_type' } }
        : await this.bucket.save({
            restaurantId: request.restaurantId,
            name: `${request.messageId}.${extension}`,
            content: file.content,
            contentType,
            timeoutMs: request.deadline.remainingMs(MEDIA_TRANSFER_LIMIT_MS),
          });
    if (!result.ok) {
      this.logger.warn('No se pudo guardar un archivo en el bucket', {
        ...fieldsOf(request),
        reason: reasonOf(result.failure),
      });
    }
    return result;
  }

  /** What it says, empty if it has no words, or null if nobody could transcribe it. */
  private async hear(
    request: FileRequest,
    { content, mimeType }: MediaFile,
  ): Promise<string | null> {
    const result = await this.transcriptions.run(() => {
      // The time left is what there is when its place comes, not when it was asked for.
      const timeoutMs = request.deadline.remainingMs(TRANSCRIPTION_LIMIT_MS);
      return this.transcriber.transcribe({
        content,
        mimeType,
        timeoutMs: timeoutMs < SHORTEST_TRANSCRIPTION_MS ? 0 : timeoutMs,
      });
    });
    if (!result.ok) {
      this.logger.warn('No se pudo transcribir una nota de voz', {
        ...fieldsOf(request),
        reason: reasonOf(result.failure),
      });
      return null;
    }
    const text = result.value.text.trim();
    return /[\p{L}\p{N}]/u.test(text) ? text : '';
  }

  /** Returns what the message says now: if two turns transcribe it, the first one decides. */
  private write(
    { restaurantId, messageId }: FileRequest,
    {
      text,
      mediaKey,
      usage,
    }: {
      text: string;
      mediaKey: string | null;
      usage: { conversationId: string; audioSeconds: number };
    },
  ): Promise<string> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const { tx } = context;
      // Both turns paid for theirs, also the one that decides nothing.
      await recordUsage(context, { ...usage, at: this.clock.now() });
      const { count } = await tx.message.updateMany({
        where: { restaurantId, id: messageId, text: null },
        data: { text, mediaKey },
      });
      if (count > 0) {
        return text;
      }
      const written = await tx.message.findFirstOrThrow({
        where: { restaurantId, id: messageId },
        select: { text: true },
      });
      return written.text ?? text;
    });
  }
}

function outcomeOf(text: string): VoiceNoteOutcome {
  return text === '' ? { outcome: 'not_understood' } : { outcome: 'transcribed', text };
}

/** Meta refuses what it no longer has, and what we do not admit. The rest may work later. */
function problemOf(failure: ExternalFailure): MediaProblem {
  const isGone = failure.reason === 'rejected' && !ACCESS_CODES.has(failure.code);
  return { outcome: isGone ? 'missing' : 'failed' };
}

function isTooLarge(failure: ExternalFailure): boolean {
  return failure.reason === 'rejected' && failure.code === 'too_large';
}

function reasonOf(failure: ExternalFailure): string {
  return failure.reason === 'rejected' ? failure.code : failure.reason;
}

/** Without what comes after it, as in `audio/ogg; codecs=opus`. */
function typeOf({ mimeType }: MediaFile): string {
  return mimeType.split(';', 1).join('').trim().toLowerCase();
}

function fieldsOf({ restaurantId, messageId }: FileRequest) {
  return { restaurant_id: restaurantId, message_id: messageId };
}
