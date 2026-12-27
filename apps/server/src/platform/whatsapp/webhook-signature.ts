import { createHmac, timingSafeEqual } from 'node:crypto';

const SIGNATURE = /^sha256=([0-9a-f]{64})$/i;

/**
 * Whether Meta sent these bytes: `X-Hub-Signature-256` is their HMAC with the secret of the app.
 * It needs the raw body, because the same JSON written in another way has another signature.
 */
export function isSignedByMeta(
  rawBody: Uint8Array,
  signature: string | undefined,
  appSecret: string,
): boolean {
  const received = SIGNATURE.exec(signature ?? '')?.[1];
  if (received === undefined) {
    return false;
  }
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return timingSafeEqual(Buffer.from(received, 'hex'), expected);
}
