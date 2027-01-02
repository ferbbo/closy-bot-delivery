import { describe, expect, it } from '@jest/globals';

import { monthOf, monthSchema, periodOf } from './month.js';

describe('months of Bogotá', () => {
  it.each([
    ['2027-01-01T04:59:59.999Z', '2026-12'],
    ['2027-01-01T05:00:00Z', '2027-01'],
    ['2027-02-01T04:59:59.999Z', '2027-01'],
  ])('%s is in %s', (moment, month) => {
    expect(monthOf(new Date(moment))).toBe(month);
  });

  it.each([
    ['2026-12', '2026-12-01T05:00:00.000Z', '2027-01-01T05:00:00.000Z'],
    ['2028-02', '2028-02-01T05:00:00.000Z', '2028-03-01T05:00:00.000Z'],
  ])('%s goes from midnight to midnight', (month, from, to) => {
    const period = periodOf(month);

    expect([period.from.toISOString(), period.to.toISOString()]).toEqual([from, to]);
  });

  it.each(['2027-00', '2027-13', '2027-1', '1999-01', '2027-01-01', '', ' 2027-01'])(
    '«%s» is not a month',
    (text) => {
      expect(monthSchema.safeParse(text).success).toBe(false);
    },
  );
});
