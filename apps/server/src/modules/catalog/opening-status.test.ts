import { describe, expect, it } from '@jest/globals';

import type { OpeningWindow } from './catalog.js';
import { openStatusAt } from './opening-status.js';

const MONDAY = 1;
const FRIDAY = 5;
const SATURDAY = 6;

describe('openStatusAt, in the time of Bogota', () => {
  // 2026-11-30 is a Monday and 2026-12-04 a Friday. Bogota is five hours behind UTC.
  const windows: OpeningWindow[] = [
    { day: MONDAY, open: '11:00', close: '22:00' },
    { day: FRIDAY, open: '18:00', close: '02:00' },
  ];

  it.each([
    ['Monday at noon', '2026-11-30T17:00:00Z'],
    ['Monday at 11:00, when it opens', '2026-11-30T16:00:00Z'],
    ['Monday one second before it closes', '2026-12-01T02:59:59Z'],
    ['Friday at 23:30, already Saturday in UTC', '2026-12-05T04:30:00Z'],
    ['Saturday at 01:59, in the window of Friday', '2026-12-05T06:59:59Z'],
  ])('is open on %s', (_moment, now) => {
    expect(openStatusAt(windows, new Date(now))).toEqual({ open: true });
  });

  it.each([
    ['Monday one second before it opens', '2026-11-30T15:59:59Z', '2026-11-30T16:00:00Z'],
    ['Monday at 22:00, when it closes', '2026-12-01T03:00:00Z', '2026-12-04T23:00:00Z'],
    ['Saturday at 02:00, when it closes', '2026-12-05T07:00:00Z', '2026-12-07T16:00:00Z'],
    ['Sunday at noon', '2026-12-06T17:00:00.500Z', '2026-12-07T16:00:00Z'],
  ])('is closed on %s and says when it opens', (_moment, now, opensAt) => {
    expect(openStatusAt(windows, new Date(now))).toEqual({
      open: false,
      opensAt: new Date(opensAt),
    });
  });

  it('a window of Saturday continues on Sunday, when the week starts again', () => {
    const weekend: OpeningWindow[] = [{ day: SATURDAY, open: '20:00', close: '03:00' }];

    // Sunday 2026-12-06, at 02:30 and at 03:00.
    expect(openStatusAt(weekend, new Date('2026-12-06T07:30:00Z'))).toEqual({ open: true });
    expect(openStatusAt(weekend, new Date('2026-12-06T08:00:00Z'))).toEqual({
      open: false,
      opensAt: new Date('2026-12-13T01:00:00Z'),
    });
  });

  it('opens again the same day after a pause, whatever the order of the windows', () => {
    const lunchAndDinner: OpeningWindow[] = [
      { day: MONDAY, open: '18:00', close: '22:00' },
      { day: MONDAY, open: '11:00', close: '15:00' },
    ];

    expect(openStatusAt(lunchAndDinner, new Date('2026-11-30T21:00:00Z'))).toEqual({
      open: false,
      opensAt: new Date('2026-11-30T23:00:00Z'),
    });
  });

  it('is open 24 hours when it closes at the time it opened', () => {
    const allDay: OpeningWindow[] = [{ day: MONDAY, open: '08:00', close: '08:00' }];

    expect(openStatusAt(allDay, new Date('2026-12-01T12:59:59Z'))).toEqual({ open: true });
    expect(openStatusAt(allDay, new Date('2026-12-01T13:00:00Z'))).toEqual({
      open: false,
      opensAt: new Date('2026-12-07T13:00:00Z'),
    });
  });

  it('without windows is closed and nobody knows until when', () => {
    expect(openStatusAt([], new Date('2026-11-30T17:00:00Z'))).toEqual({
      open: false,
      opensAt: null,
    });
  });
});
