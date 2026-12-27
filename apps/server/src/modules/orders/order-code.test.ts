import { describe, expect, it } from '@jest/globals';

import { newOrderCode, ORDER_CODE_ATTEMPTS } from './order-code.js';

describe('newOrderCode', () => {
  it.each([
    [0, /^[FHKLMRX][1-9]\d{2}$/],
    [2, /^[FHKLMRX][1-9]\d{3}$/],
    [ORDER_CODE_ATTEMPTS - 1, /^[FHKLMRX][1-9]\d{5}$/],
  ])('is short to say, and only grows after some attempts: %d', (attempt, shape) => {
    for (let made = 0; made < 200; made += 1) {
      expect(newOrderCode(attempt)).toMatch(shape);
    }
  });

  it('does not say how many orders there are', () => {
    const codes = new Set(Array.from({ length: 50 }, () => newOrderCode(0)));

    expect(codes.size).toBeGreaterThan(25);
  });
});
