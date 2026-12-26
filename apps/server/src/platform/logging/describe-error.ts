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
export function describeError(error: unknown, redact: Redact): ErrorDescription {
  try {
    return describe(error, redact, MAXIMUM_CAUSES);
  } catch {
    // Anything can be thrown. If this failed, Node would print the whole error instead.
    return { name: 'unreadable' };
  }
}

function describe(error: unknown, redact: Redact, causesLeft: number): ErrorDescription {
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
      causesLeft > 0 && { cause: describe(error.cause, redact, causesLeft - 1) }),
  };
}

/** The message may imitate a frame, so only what comes after it counts as the stack. */
function stackFrames(error: Error): string[] {
  return linesAfterMessage(error)
    .filter((line) => STACK_FRAME.test(line))
    .map((line) => line.trim());
}

/** Empty if the message changed after the error was created: there is no way to know where it ends. */
function linesAfterMessage({ name, message, stack = '' }: Error): string[] {
  if (message === '') {
    const [header, ...lines] = stack.split('\n');
    return header === name || header === `${name}: ` ? lines : [];
  }
  const start = stack.indexOf(message);
  return start === -1 ? [] : stack.slice(start + message.length).split('\n');
}
