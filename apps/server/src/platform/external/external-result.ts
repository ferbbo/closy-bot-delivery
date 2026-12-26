/** Why a call to an external service did not give what was asked. */
export type ExternalFailure =
  /** It did not answer within the time limit, or there was no time left to call. */
  | { reason: 'timeout' }
  /** Too many calls: a 429. */
  | { reason: 'rate_limited' }
  /** A 5xx, or no connection. */
  | { reason: 'unavailable' }
  /** It answered something that does not match its schema. */
  | { reason: 'invalid_response' }
  /**
   * It refused this request, so repeating it is useless. The code is the one of the provider, never
   * its message, which may repeat what we sent.
   */
  | { reason: 'rejected'; code: string };

/** External services do not throw when they fail: failing is part of what they do. */
export type ExternalResult<Value> =
  { ok: true; value: Value } | { ok: false; failure: ExternalFailure };

/** Every external call says how long it may take. With no time left, it fails without calling. */
export interface TimeLimited {
  timeoutMs: number;
}
