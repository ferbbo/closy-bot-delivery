import { formatPesos } from './api.js';

const MONTH = new Intl.DateTimeFormat('es-CO', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const COUNT = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const DECIMAL = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });

/** There is nothing to divide by: it is not a zero. */
const NONE = '—';

const startOf = (month: string) => new Date(`${month}-01T00:00:00Z`);

/** `enero de 2027`. */
export const formatMonth = (month: string): string => MONTH.format(startOf(month));

/** The one that many months after, or before if it is negative. */
export function monthAfter(month: string, months: number): string {
  const date = startOf(month);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 7);
}

export const formatCount = (count: number): string => COUNT.format(count);

export const formatMinutes = (seconds: number): string => `${DECIMAL.format(seconds / 60)} min`;

export const formatAverage = (total: number, among: number): string =>
  among === 0 ? NONE : DECIMAL.format(total / among);

export const formatAveragePesos = (total: number, among: number): string =>
  among === 0 ? NONE : formatPesos(Math.round(total / among));
