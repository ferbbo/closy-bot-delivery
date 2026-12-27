import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { type OrderContent, totalsOf } from './orders.js';

const content = (changes: Partial<OrderContent> = {}): OrderContent => ({
  items: [
    {
      productId: randomUUID(),
      name: 'Hamburguesa',
      unitPrice: 20_000,
      quantity: 2,
      modifiers: [
        { modifierId: randomUUID(), name: 'Queso', additionalPrice: 3_000 },
        { modifierId: randomUUID(), name: 'Tocineta', additionalPrice: 4_000 },
      ],
      notes: '',
    },
    {
      productId: randomUUID(),
      name: 'Papas',
      unitPrice: 8_000,
      quantity: 1,
      modifiers: [],
      notes: '',
    },
  ],
  address: 'Calle 1 # 2-3',
  deliveryZoneId: randomUUID(),
  deliveryFee: 5_000,
  paymentMethod: 'cash',
  ...changes,
});

describe('totalsOf', () => {
  it('charges the modifiers of each unit, and the delivery once', () => {
    expect(totalsOf(content())).toEqual({ subtotal: 62_000, total: 67_000 });
  });

  it.each([
    ['nothing to cook', () => content({ items: [] })],
    ['a negative fee', () => content({ deliveryFee: -1 })],
    [
      'a dish that costs less than nothing, even if the rest makes up for it',
      () => {
        const base = content();
        const [burger, ...rest] = base.items;
        return {
          ...base,
          items: burger ? [burger, ...rest, { ...burger, unitPrice: -8_000 }] : [],
        };
      },
    ],
    [
      'half pesos that add up to a whole',
      () => {
        const base = content();
        return {
          ...base,
          items: base.items.map((item) => ({ ...item, unitPrice: 0.5, quantity: 2 })),
        };
      },
    ],
    ['cents', () => content({ deliveryFee: 0.5 })],
    [
      'a quantity of zero',
      () => {
        const base = content();
        return { ...base, items: base.items.map((item) => ({ ...item, quantity: 0 })) };
      },
    ],
  ])('refuses an order with %s', (_name, build) => {
    expect(() => totalsOf(build())).toThrow('Un pedido necesita platos');
  });
});
