import { describe, expect, it } from '@jest/globals';

import { SystemClock } from './clock.js';
import { FakeClock } from './fake-clock.js';

describe('SystemClock', () => {
  it('tells the time of the machine', () => {
    const before = Date.now();
    const now = new SystemClock().now().getTime();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });
});

describe('FakeClock', () => {
  it('stands still until it is told to move', () => {
    const clock = new FakeClock('2026-12-31T22:00:00Z');

    expect(clock.now()).toEqual(clock.now());

    clock.advance(1_500);
    expect(clock.now().toISOString()).toBe('2026-12-31T22:00:01.500Z');

    clock.set('2027-01-01T00:00:00Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('does not change when the caller edits a date it received', () => {
    const clock = new FakeClock('2026-12-31T22:00:00Z');

    clock.now().setFullYear(1999);

    expect(clock.now().toISOString()).toBe('2026-12-31T22:00:00.000Z');
  });

  it('rejects a time that does not exist', () => {
    expect(() => new FakeClock('mañana')).toThrow('Hora inválida');
    expect(() => {
      new FakeClock('2026-12-31T22:00:00Z').advance(NaN);
    }).toThrow('Hora inválida');
  });
});
