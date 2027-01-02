import { Injectable } from '@nestjs/common';

import { InjectionGuard } from '../../platform/ai/injection-guard.js';
import { Clock } from '../../platform/clock/clock.js';
import { Deadline } from '../../platform/clock/deadline.js';
import { DECISION_LIMIT_MS, TURN_LIMIT_MS } from '../../platform/config/limits.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import {
  AgentFailure,
  Agent,
  type AgentOutcome,
  NO_CHANGES,
  type SpentTokens,
  type TurnEnding,
} from '../agent/agent.js';
import { InboundMedia } from './media/inbound-media.js';
import { type CloseOutcome, TurnCloser, type TurnResult } from './turn-closer.js';
import {
  IMAGES_PER_TURN,
  INJECTION_THRESHOLD,
  TURN_TEXT_LIMIT,
  VOICE_NOTES_PER_TURN,
} from './turn-limits.js';
import { fieldsOf, type Turn, TurnQueue } from './turn-queue.js';
import { type PendingMessage, TurnReader, type TurnSituation } from './turn-reader.js';
import {
  closedText,
  IMAGE_MISSING,
  ONLY_ORDERS,
  TOO_MUCH_TEXT,
  UNREADABLE,
  VOICE_NOTE_MISSING,
  VOICE_NOTE_NOT_UNDERSTOOD,
  VOICE_NOTE_TOO_LONG,
} from './turn-texts.js';

type Attended =
  | { done: true; result: Omit<TurnResult, 'messageIds'> }
  /** A file did not arrive: the turn is worth repeating. */
  | { done: false };

interface ReadMessages {
  /** What the customer said, as it arrived. */
  texts: string[];
  /** What has to be asked again. */
  notes: string[];
}

/** One turn, from its lease to its close. Nothing here is called with a transaction open. */
@Injectable()
export class TurnRunner {
  private readonly logger: AppLogger;

  constructor(
    private readonly queue: TurnQueue,
    private readonly reader: TurnReader,
    private readonly closer: TurnCloser,
    private readonly media: InboundMedia,
    private readonly injections: InjectionGuard,
    private readonly agent: Agent,
    private readonly clock: Clock,
    logger: AppLogger,
  ) {
    this.logger = logger.for(TurnRunner.name);
  }

  /** It only throws if Postgres does not let it give the turn back: then the watchdog does. */
  async run(turn: Turn): Promise<void> {
    const startedAt = this.clock.now().getTime();
    let spent: SpentTokens = { tokens: 0, outputTokens: 0 };
    try {
      const deadline = new Deadline(this.clock, TURN_LIMIT_MS);
      const situation = await this.reader.read(turn);
      if (!situation) {
        await this.closer.closeQuietly(turn);
        return;
      }
      const attended = await this.attend(turn, situation, deadline);
      if (attended.done) {
        spent = attended.result.outcome;
        const messageIds = situation.messages.map(({ id }) => id);
        const outcome = await this.closer.close(turn, { messageIds, ...attended.result });
        this.report(turn, outcome, this.clock.now().getTime() - startedAt);
        if (outcome !== 'outdated') {
          return;
        }
      } else {
        this.logger.warn('No se pudo traer un archivo del cliente', fieldsOf(turn));
      }
    } catch (error) {
      const failedHalfway = error instanceof AgentFailure;
      if (failedHalfway) {
        spent = error.spent;
      }
      this.logger.error('Un turno falló', fieldsOf(turn), failedHalfway ? error.cause : error);
    }
    await this.queue.giveBack(turn, spent);
  }

  private async attend(
    turn: Turn,
    situation: TurnSituation,
    deadline: Deadline,
  ): Promise<Attended> {
    const { messages, opening, hasOrderInProgress, hasUnpaidOrder } = situation;
    const receipts = hasUnpaidOrder ? messages.filter(({ kind }) => kind === 'image') : [];
    const kept = await this.keepImages(turn, receipts, deadline);
    if (!kept) {
      return { done: false };
    }
    // Whatever needs a model comes after the checks that are free (H-10).
    if (situation.isOverLimits) {
      return finish({ kind: 'escalate', reason: 'limit_reached' }, kept);
    }
    if (!opening.open && !hasOrderInProgress) {
      const isOnlyReceipts = receipts.length === messages.length && !messages.some(hasWords);
      const text = isOnlyReceipts ? '' : closedText(opening.opensAt, this.clock.now());
      return finish({ kind: 'reply', text }, kept);
    }
    if (messages.filter(({ kind }) => kind === 'audio').length > VOICE_NOTES_PER_TURN) {
      return finish({ kind: 'reply', text: TOO_MUCH_TEXT }, { ...kept, stalled: true });
    }
    const read = await this.readMessages(turn, messages, { hasUnpaidOrder, deadline });
    if (!read) {
      return { done: false };
    }
    const { texts } = read;
    const extras = { images: kept.images, notes: [...kept.notes, ...read.notes] };
    if (texts.length === 0) {
      return finish({ kind: 'reply', text: '' }, extras);
    }
    if (texts.join('\n').length > TURN_TEXT_LIMIT) {
      return finish({ kind: 'reply', text: TOO_MUCH_TEXT }, { ...extras, stalled: true });
    }
    if (await this.looksLikeInjection(turn, texts, deadline)) {
      return finish({ kind: 'reply', text: ONLY_ORDERS }, { ...extras, stalled: true });
    }
    const outcome = await this.agent.respond({
      turnId: turn.turnId,
      restaurant: { id: turn.restaurantId, name: situation.restaurantName },
      conversationId: turn.conversationId,
      customerId: turn.customerId,
      history: situation.history,
      messages: texts,
      acceptsOrders: opening.open,
      deadline,
    });
    return { done: true, result: { ...extras, outcome } };
  }

  /** Null if one of them did not arrive. One that Meta no longer has is asked for again. */
  private async keepImages(
    { restaurantId }: Turn,
    images: PendingMessage[],
    deadline: Deadline,
  ): Promise<Pick<TurnResult, 'images' | 'notes'> | null> {
    const outcomes = await Promise.all(
      images.slice(-IMAGES_PER_TURN).map(async ({ id: messageId }) => ({
        messageId,
        image: await this.media.keepImage({ restaurantId, messageId, deadline }),
      })),
    );
    if (outcomes.some(({ image }) => image.outcome === 'failed')) {
      return null;
    }
    return {
      images: outcomes.flatMap(({ messageId, image }) =>
        image.outcome === 'kept' ? [{ messageId, mediaKey: image.mediaKey }] : [],
      ),
      notes: outcomes.some(({ image }) => image.outcome === 'missing') ? [IMAGE_MISSING] : [],
    };
  }

  /** Null if a voice note did not arrive, or nobody could transcribe it. */
  private async readMessages(
    { restaurantId }: Turn,
    messages: PendingMessage[],
    { hasUnpaidOrder, deadline }: { hasUnpaidOrder: boolean; deadline: Deadline },
  ): Promise<ReadMessages | null> {
    const read = await Promise.all(
      messages.map(async (message): Promise<{ text?: string; note?: string } | null> => {
        if (message.kind === 'audio') {
          const voice = await this.media.transcribe({
            restaurantId,
            messageId: message.id,
            deadline,
          });
          switch (voice.outcome) {
            case 'transcribed':
              return { text: voice.text };
            case 'not_understood':
              return { note: VOICE_NOTE_NOT_UNDERSTOOD };
            case 'too_long':
              return { note: VOICE_NOTE_TOO_LONG };
            case 'missing':
              return { note: VOICE_NOTE_MISSING };
            case 'failed':
              return null;
          }
        }
        const isReadable =
          message.kind === 'text' ? hasWords(message) : message.kind === 'image' && hasUnpaidOrder;
        return {
          ...(hasWords(message) && { text: message.text ?? '' }),
          ...(!isReadable && { note: UNREADABLE }),
        };
      }),
    );
    const complete = read.filter((message) => message !== null);
    if (complete.length < read.length) {
      return null;
    }
    return {
      texts: complete.flatMap(({ text }) => text ?? []),
      // Two stickers are asked about once.
      notes: [...new Set(complete.flatMap(({ note }) => note ?? []))],
    };
  }

  /** A support, not a barrier: the tools do not obey the customer either. Without it, it goes on. */
  private async looksLikeInjection(
    turn: Turn,
    texts: string[],
    deadline: Deadline,
  ): Promise<boolean> {
    const assessed = await this.injections.assess({
      text: texts.join('\n'),
      timeoutMs: deadline.remainingMs(DECISION_LIMIT_MS),
    });
    if (!assessed.ok) {
      this.logger.warn('El clasificador de inyecciones no respondió', {
        ...fieldsOf(turn),
        reason: assessed.failure.reason,
      });
      return false;
    }
    return assessed.value.probability >= INJECTION_THRESHOLD;
  }

  private report(turn: Turn, outcome: CloseOutcome, durationMs: number): void {
    const fields = { ...fieldsOf(turn), duration_ms: durationMs };
    switch (outcome) {
      case 'closed':
        this.logger.info('Turno cerrado', fields);
        break;
      case 'lost':
        this.logger.warn('Un turno perdió su reserva: no escribió nada', fields);
        break;
      case 'outdated':
        this.logger.warn('Algo cambió durante el turno: se repite', fields);
        break;
    }
  }
}

function hasWords({ text }: PendingMessage): boolean {
  return text !== null && text.trim() !== '';
}

/** An answer that did not need the agent. */
function finish(
  ending: TurnEnding,
  {
    images = [],
    notes = [],
    stalled = false,
  }: Partial<Pick<TurnResult, 'images' | 'notes'>> & { stalled?: boolean } = {},
): Attended {
  const outcome: AgentOutcome = {
    outcome: 'finished',
    ending,
    changes: NO_CHANGES,
    stalled,
    tokens: 0,
    outputTokens: 0,
  };
  return { done: true, result: { images, notes, outcome } };
}
