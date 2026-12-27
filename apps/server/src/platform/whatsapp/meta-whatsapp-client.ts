import { z } from 'zod';

import type { ExternalFailure, ExternalResult } from '../external/external-result.js';
import { SafeError } from '../logging/safe-error.js';
import { type MediaFile, type TextMessage, WhatsAppClient } from './whatsapp-client.js';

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
const errorSchema = z.object({ error: z.object({ code: z.number().int() }) });

export class MetaWhatsAppClient extends WhatsAppClient {
  private readonly baseUrl: string;

  constructor({ apiUrl, apiVersion }: { apiUrl: string; apiVersion: string }) {
    super();
    this.baseUrl = `${apiUrl.replace(/\/+$/, '')}/${apiVersion}`;
  }

  async sendText(message: TextMessage): Promise<ExternalResult<{ messageId: string }>> {
    const { phoneNumberId, accessToken, to, text, timeoutMs } = message;
    if (timeoutMs <= 0) {
      return failed({ reason: 'timeout' });
    }
    // It also covers reading the answer.
    const signal = AbortSignal.timeout(timeoutMs);
    let status: number;
    let body: string;
    try {
      const response = await fetch(
        `${this.baseUrl}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to,
            type: 'text',
            text: { body: text },
          }),
          // Following a redirect would turn the POST into a GET.
          redirect: 'error',
          signal,
        },
      );
      status = response.status;
      body = await response.text();
    } catch {
      return failed({ reason: signal.aborted ? 'timeout' : 'unavailable' });
    }
    const answer = parseJson(body);
    if (status < 200 || status > 299) {
      return failed(failureOf(status, answer));
    }
    const accepted = acceptedSchema.safeParse(answer);
    return accepted.success
      ? { ok: true, value: { messageId: accepted.data.messages[0].id } }
      : failed({ reason: 'invalid_response' });
  }

  downloadMedia(): Promise<ExternalResult<MediaFile>> {
    return Promise.reject(
      new SafeError('La descarga de archivos de Meta todavía no existe: la implementa M2.2'),
    );
  }
}

function failureOf(status: number, answer: unknown): ExternalFailure {
  const error = errorSchema.safeParse(answer);
  const code = error.success ? error.data.error.code : undefined;
  const reason = (code === undefined ? undefined : KNOWN_CODES.get(code)) ?? reasonOf(status);
  return reason === 'rejected'
    ? { reason, code: code?.toString() ?? `http_${status.toString()}` }
    : { reason };
}

function reasonOf(status: number): 'rate_limited' | 'unavailable' | 'rejected' {
  if (status === 429) {
    return 'rate_limited';
  }
  return status >= 500 ? 'unavailable' : 'rejected';
}

function failed(failure: ExternalFailure): { ok: false; failure: ExternalFailure } {
  return { ok: false, failure };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
