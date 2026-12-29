import { setTimeout as sleep } from 'node:timers/promises';

import { SafeError } from '../logging/safe-error.js';

/** Fails if the work takes longer. The work goes on by itself, and nobody waits for it. */
export async function withTimeLimit<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  const done = new AbortController();
  const limit = sleep(milliseconds, undefined, { signal: done.signal }).then(() => {
    throw new SafeError('La consulta no respondió a tiempo');
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    done.abort();
  }
}
