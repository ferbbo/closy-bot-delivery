/**
 * An error whose message we wrote ourselves and carries no data. Logs hide the message of every
 * other error, because libraries often copy into it the value that failed.
 */
export class SafeError extends Error {
  override readonly name = 'SafeError';
}
