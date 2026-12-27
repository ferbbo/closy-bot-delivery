import { describe, expect, it } from '@jest/globals';

import { ParallelLimit } from './parallel-limit.js';

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('ParallelLimit', () => {
  it('never runs more than its limit at once, and runs the rest in order', async () => {
    const limit = new ParallelLimit(2);
    const started: number[] = [];
    const ends: (() => void)[] = [];
    const works = [0, 1, 2, 3].map((index) =>
      limit.run(async () => {
        started.push(index);
        await new Promise<void>((resolve) => (ends[index] = resolve));
        return index;
      }),
    );

    await settled();
    expect(started).toEqual([0, 1]);
    ends[1]?.();
    await settled();
    expect(started).toEqual([0, 1, 2]);
    ends[0]?.();
    ends[2]?.();
    await settled();
    ends[3]?.();

    expect(await Promise.all(works)).toEqual([0, 1, 2, 3]);
  });

  it('still has the same limit after some had to wait', async () => {
    const limit = new ParallelLimit(1);
    await Promise.all([1, 2, 3].map(() => limit.run(() => Promise.resolve())));
    let started = 0;
    const work = () => {
      started += 1;
      return new Promise<void>(() => undefined);
    };

    void limit.run(work);
    void limit.run(work);
    await settled();

    expect(started).toBe(1);
  });

  it('frees its place when the work throws', async () => {
    const limit = new ParallelLimit(1);

    await expect(limit.run(() => Promise.reject(new Error('falló')))).rejects.toThrow('falló');

    expect(await limit.run(() => Promise.resolve('sigue'))).toBe('sigue');
  });
});
