import { describe, expect, it } from '@jest/globals';

import { withTimeLimit } from './time-limit.js';

describe('withTimeLimit', () => {
  it('gives what the work gives, or its own failure', async () => {
    expect(await withTimeLimit(Promise.resolve(7), 1_000)).toBe(7);
    await expect(withTimeLimit(Promise.reject(new Error('sin red')), 1_000)).rejects.toThrow(
      'sin red',
    );
  });

  it('does not wait forever for an answer that never comes', async () => {
    await expect(withTimeLimit(new Promise(() => undefined), 10)).rejects.toThrow('a tiempo');
  });
});
