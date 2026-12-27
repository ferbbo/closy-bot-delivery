import { describe, expect, it } from '@jest/globals';

import { Deadline } from './deadline.js';
import { FakeClock } from './fake-clock.js';

describe('Deadline', () => {
  const clock = () => new FakeClock('2026-12-28T00:30:00Z');

  it('gives each call its own limit while there is time', () => {
    expect(new Deadline(clock(), 45_000).remainingMs(20_000)).toBe(20_000);
  });

  it('gives only what is left when it is less than the limit of the call', () => {
    const time = clock();
    const deadline = new Deadline(time, 45_000);

    time.advance(40_000);

    expect(deadline.remainingMs(20_000)).toBe(5_000);
  });

  it('never gives a negative time once it passed', () => {
    const time = clock();
    const deadline = new Deadline(time, 45_000);

    time.advance(60_000);

    expect(deadline.remainingMs(20_000)).toBe(0);
  });
});
