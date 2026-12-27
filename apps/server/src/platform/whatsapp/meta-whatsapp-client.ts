import { z } from 'zod';

import { MEDIA_SIZE_LIMIT_BYTES } from '../config/limits.js';
import type { ExternalFailure, ExternalResult } from '../external/external-result.js';
import { callHttp, failureOfStatus, type HttpAnswer, readJson } from '../external/http-call.js';
import {
  type MediaFile,
  type MediaRequest,
  type TextMessage,
  WhatsAppClient,
} from './whatsapp-client.js';

/**
 * The codes of Meta decide before the HTTP status, which is not reliable: a limit may come with a
 * 400, and a refusal with a 500. A code that is not here follows the status.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 */
const KNOWN_CODES = new Map<number, 'rate_limited' | 'unavailable' | 'rejected'>([
  /** Limits: calls of the app, the account, the number, complaints, and the same customer. */
  [4, 'rate_limited'],
  [80007, 'rate_limited'],
  [130429, 'rate_limited'],
  [131048, 'rate_limited'],
  [131056, 'rate_limited'],
  /** Meta is overloaded, has an unknown error or keeps the number in maintenance. */
  [2, 'unavailable'],
  [131000, 'unavailable'],
  [131016, 'unavailable'],
  [131057, 'unavailable'],
  [133004, 'unavailable'],
  /** The customer blocked us, has no WhatsApp, or wrote more than 24 hours ago. */
  [130403, 'rejected'],
  [131026, 'rejected'],
  [131047, 'rejected'],
]);

const acceptedSchema = z.object({ messages: z.tuple([z.object({ id: z.string().min(1) })]) });
const mediaSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  mime_type: z.string().min(1),
  file_size: z.number().optional(),
});
const errorSchema = z.object({ error: z.object({ code: z.number().int() }) });

export class MetaWhatsAppClient extends WhatsAppClient {
  private readonly baseUrl: string;

  constructor({ apiUrl, apiVersion }: { apiUrl: string; apiVersion: string }) {
    super();
    this.baseUrl = `${apiUrl.replace(/\/+$/, '')}/${apiVersion}`;
  }

  async sendText(message: TextMessage): Promise<ExternalResult<{ messageId: string }>> {
    const { phoneNumberId, accessToken, to, text, timeoutMs } = message;
    const result = await callHttp(`${this.baseUrl}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: text },
      }),
      timeoutMs,
    });
    if (!result.ok) {
      return result;
    }
    const { status } = result.value;
    if (status < 200 || status > 299) {
      return { ok: false, failure: failureOf(result.value) };
    }
    const accepted = acceptedSchema.safeParse(readJson(result.value));
    return accepted.success
      ? { ok: true, value: { messageId: accepted.data.messages[0].id } }
      : { ok: false, failure: { reason: 'invalid_response' } };
  }

  /** Meta gives first the address of the file, which works for five minutes, and then the file. */
  async downloadMedia({
    mediaId,
    accessToken,
    timeoutMs,
  }: MediaRequest): Promise<ExternalResult<MediaFile>> {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const startedAt = performance.now();
    const described = await callHttp(`${this.baseUrl}/${encodeURIComponent(mediaId)}`, {
      headers,
      timeoutMs,
    });
    if (!described.ok) {
      return described;
    }
    if (described.value.status !== 200) {
      return { ok: false, failure: failureOf(described.value) };
    }
    const media = mediaSchema.safeParse(readJson(described.value));
    if (!media.success) {
      return { ok: false, failure: { reason: 'invalid_response' } };
    }
    const { url, mime_type: mimeType, file_size: bytes } = media.data;
    if (bytes !== undefined && bytes > MEDIA_SIZE_LIMIT_BYTES) {
      return { ok: false, failure: { reason: 'rejected', code: 'too_large' } };
    }
    const file = await callHttp(url, {
      headers,
      maximumBytes: MEDIA_SIZE_LIMIT_BYTES,
      // Whole milliseconds: both calls share one limit.
      timeoutMs: Math.floor(timeoutMs - (performance.now() - startedAt)),
    });
    if (!file.ok) {
      return file;
    }
    return file.value.status === 200
      ? { ok: true, value: { content: file.value.body, mimeType } }
      : { ok: false, failure: failureOf(file.value) };
  }
}

function failureOf(answer: HttpAnswer): ExternalFailure {
  const error = errorSchema.safeParse(readJson(answer));
  const byStatus = failureOfStatus(answer.status);
  if (!error.success) {
    return byStatus;
  }
  const { code } = error.data.error;
  const reason = KNOWN_CODES.get(code) ?? byStatus.reason;
  return reason === 'rejected' ? { reason, code: code.toString() } : { reason };
}
