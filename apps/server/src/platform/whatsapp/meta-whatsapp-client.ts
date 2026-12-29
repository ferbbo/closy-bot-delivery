import { z } from 'zod';

import { MEDIA_SIZE_LIMIT_BYTES } from '../config/limits.js';
import type { ExternalResult } from '../external/external-result.js';
import { callHttp, readJson } from '../external/http-call.js';
import { failureOf } from './meta-errors.js';
import {
  type MediaFile,
  type MediaRequest,
  type TextMessage,
  WhatsAppClient,
} from './whatsapp-client.js';

const acceptedSchema = z.object({ messages: z.tuple([z.object({ id: z.string().min(1) })]) });
const mediaSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  mime_type: z.string().min(1),
  file_size: z.number().optional(),
});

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
