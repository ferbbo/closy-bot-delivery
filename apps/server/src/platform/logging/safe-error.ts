import type { Literal } from './literal.js';

/**
 * An error whose message we wrote ourselves and carries no data. Logs hide the message of every
 * other error, because libraries often copy into it the value that failed.
 */
export class SafeError<const Text extends string = string> extends Error {
  override readonly name = 'SafeError';

  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- it narrows the message
  constructor(message: Literal<Text>) {
    super(message);
  }
}
