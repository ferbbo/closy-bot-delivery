import { describe, expect, it } from '@jest/globals';

import { formatPesos } from './pesos.js';

describe('formatPesos', () => {
  it.each([
    [0, '$0'],
    [500, '$500'],
    [28_000, '$28.000'],
    [1_250_500, '$1.250.500'],
  ])('writes %d as %s', (amount, text) => {
    expect(formatPesos(amount)).toBe(text);
  });
});
