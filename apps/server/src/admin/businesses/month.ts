import { z } from 'zod';

import type { Period } from '../../platform/database/database.js';

/** Colombia has had no other offset since 1993. */
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1_000;

export const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);

export const monthOf = (moment: Date): string =>
  new Date(moment.getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 7);

/** From midnight in Bogotá of its first day to the one of the next month. */
export function periodOf(month: string): Period {
  const [year = 0, number = 0] = month.split('-').map(Number);
  // Date.UTC counts the months from zero, and the twelfth is January of the next year.
  const start = (index: number) => new Date(Date.UTC(year, index) + BOGOTA_OFFSET_MS);
  return { from: start(number - 1), to: start(number) };
}
