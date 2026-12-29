import { z } from 'zod';

import type { ExternalFailure } from '../external/external-result.js';
import { failureOfStatus, type HttpAnswer, readJson } from '../external/http-call.js';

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
  /** Ten registrations of a number in 72 hours: another one only makes the wait longer. */
  [133016, 'rejected'],
]);

const errorSchema = z.object({ error: z.object({ code: z.number().int() }) });

/** Why Meta did not do what we asked, from an answer that is not a 2xx. */
export function failureOf(answer: HttpAnswer): ExternalFailure {
  const error = errorSchema.safeParse(readJson(answer));
  const byStatus = failureOfStatus(answer.status);
  if (!error.success) {
    return byStatus;
  }
  const { code } = error.data.error;
  const reason = KNOWN_CODES.get(code) ?? byStatus.reason;
  return reason === 'rejected' ? { reason, code: code.toString() } : { reason };
}
