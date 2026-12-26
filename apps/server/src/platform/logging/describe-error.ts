import { RuntimeException } from '@nestjs/core/internal';

import { safeCode } from './log-fields.js';
import type { Redact } from './redact.js';
import { SafeError } from './safe-error.js';

export interface ErrorDescription {
  name: string;
  code?: string;
  message?: string;
  stack?: string[];
  cause?: ErrorDescription;
}

const MAXIMUM_CAUSES = 3;
const STACK_FRAME = /^\s+at .+:\d+:\d+\)?$/;

/**
 * What a log may tell about an error: its name, its code and where it happened. The message stays
 * out because Postgres, Prisma and the parsers copy the value that failed into it.
 */
export function describeError(
  error: unknown,
  redact: Redact,
  causesLeft = MAXIMUM_CAUSES,
): ErrorDescription {
  if (!(error instanceof Error)) {
    return { name: typeof error };
  }
  const { code } = error as { code?: unknown };
  // The errors of NestJS while it starts only name modules and providers.
  const isMessageSafe = error instanceof SafeError || error instanceof RuntimeException;
  const stack = stackFrames(error).map(redact);
  return {
    name: safeCode(error.name, redact),
    ...(code !== undefined && {
      code: safeCode(typeof code === 'number' ? code.toString() : code, redact),
    }),
    ...(isMessageSafe && { message: redact(error.message) }),
    ...(stack.length > 0 && { stack }),
    ...(error.cause !== undefined &&
      causesLeft > 0 && { cause: describeError(error.cause, redact, causesLeft - 1) }),
  };
}

/** The stack starts with the message, which may imitate a frame: without it there is no way to cut. */
function stackFrames({ message, stack }: Error): string[] {
  const start = stack?.indexOf(message) ?? -1;
  if (stack === undefined || start === -1 || message === '') {
    return [];
  }
  return stack
    .slice(start + message.length)
    .split('\n')
    .filter((line) => STACK_FRAME.test(line))
    .map((line) => line.trim());
}
