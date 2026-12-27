import type { OpeningWindow, OpenStatus } from './catalog.js';

/** Bogota is always five hours behind UTC: Colombia does not change its clocks. */
const BOGOTA_OFFSET_MINUTES = -5 * 60;
const MINUTE_MS = 60_000;
const DAY = 24 * 60;
const WEEK = 7 * DAY;

/** The rules of the windows are those of `openingHoursSchema`. */
export function openStatusAt(windows: OpeningWindow[], now: Date): OpenStatus {
  const minute = Math.floor(now.getTime() / MINUTE_MS);
  const minuteOfWeek = minuteOfWeekInBogota(now);
  const starts = windows.map(({ day, open, close }) => ({
    start: day * DAY + minuteOfDay(open),
    // Zero would be the whole day: it closes at the same time it opened, but of the next day.
    length: modulo(minuteOfDay(close) - minuteOfDay(open), DAY) || DAY,
  }));
  if (starts.some(({ start, length }) => modulo(minuteOfWeek - start, WEEK) < length)) {
    return { open: true };
  }
  if (starts.length === 0) {
    return { open: false, opensAt: null };
  }
  const wait = Math.min(...starts.map(({ start }) => modulo(start - minuteOfWeek, WEEK)));
  return { open: false, opensAt: new Date((minute + wait) * MINUTE_MS) };
}

/** From Sunday at 00:00. */
function minuteOfWeekInBogota(now: Date): number {
  const local = new Date(now.getTime() + BOGOTA_OFFSET_MINUTES * MINUTE_MS);
  return local.getUTCDay() * DAY + local.getUTCHours() * 60 + local.getUTCMinutes();
}

function minuteOfDay(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

/** Never negative, unlike `%`. */
function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}
