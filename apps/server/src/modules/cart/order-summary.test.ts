import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { MESSAGE_TEXT_LIMIT } from '../../platform/config/limits.js';
import type { OrderContent, OrderItem } from '../orders/orders.js';
import { fingerprintOf, summaryOf } from './order-summary.js';

const burger: OrderItem = {
  productId: 'c1f6a9d0-0000-4000-8000-000000000001',
  name: 'Hamburguesa clásica',
  unitPrice: 22_000,
  quantity: 2,
  modifiers: [
    {
      modifierId: 'c1f6a9d0-0000-4000-8000-000000000002',
      name: 'Término medio',
      additionalPrice: 0,
    },
    {
      modifierId: 'c1f6a9d0-0000-4000-8000-000000000003',
      name: 'Tocineta',
      additionalPrice: 4_000,
    },
  ],
  notes: 'Sin cebolla',
};
const fries: OrderItem = {
  productId: 'c1f6a9d0-0000-4000-8000-000000000004',
  name: 'Papas a la francesa',
  unitPrice: 8_000,
  quantity: 1,
  modifiers: [],
  notes: '',
};
const content: OrderContent = {
  items: [burger, fries],
  address: 'Calle 1 # 2-3, La Candelaria',
  deliveryZoneId: 'c1f6a9d0-0000-4000-8000-000000000005',
  deliveryFee: 5_000,
  paymentMethod: 'cash',
};

describe('summaryOf', () => {
  it('F-04 writes the exact block that the customer reads', () => {
    expect(summaryOf(content)).toEqual({
      content,
      subtotal: 60_000,
      total: 65_000,
      text: [
        '2 × Hamburguesa clásica (Término medio, Tocineta, Sin cebolla): $52.000',
        '1 × Papas a la francesa: $8.000',
        'Domicilio a Calle 1 # 2-3, La Candelaria: $5.000',
        'Pago: efectivo',
        '*Total: $65.000*',
      ].join('\n'),
    });
  });

  it.each([
    ['nequi', 'Pago: Nequi'],
    ['transfer', 'Pago: transferencia'],
  ] as const)('says how it is paid: %s', (paymentMethod, line) => {
    expect(summaryOf({ ...content, paymentMethod }).text.split('\n')).toContain(line);
  });

  it('leaves out the notes if they do not fit, and says that it keeps them', () => {
    const items = Array.from({ length: 30 }, () => ({ ...burger, notes: 'a'.repeat(200) }));

    const { text } = summaryOf({ ...content, items });

    expect(text.length).toBeLessThanOrEqual(MESSAGE_TEXT_LIMIT);
    const lines = text.split('\n');
    expect(lines.slice(0, 30)).toEqual(
      items.map(() => '2 × Hamburguesa clásica (Término medio, Tocineta): $52.000'),
    );
    expect(lines[30]).toBe('Las notas de cada plato quedan como las pediste.');
  });

  it('still shows every dish, its price and the total with the longest names there are', () => {
    const modifiers = Array.from({ length: 20 }, () => ({
      modifierId: randomUUID(),
      name: '🍔'.repeat(50),
      additionalPrice: 10_000_000,
    }));
    const items = Array.from({ length: 50 }, () => ({
      ...burger,
      name: `Plato ${'🍔'.repeat(47)}`,
      unitPrice: 10_000_000,
      quantity: 1,
      modifiers,
      notes: 'a'.repeat(200),
    }));

    const { text } = summaryOf({ ...content, address: 'a'.repeat(302), items });

    expect(text.length).toBeLessThanOrEqual(MESSAGE_TEXT_LIMIT);
    expect(text).not.toMatch(/\p{Cs}/u);
    const dishes = text.split('\n').filter((line) => line.startsWith('1 × Plato 🍔'));
    expect(dishes).toHaveLength(50);
    expect(dishes.every((line) => line.endsWith('…: $210.000.000'))).toBe(true);
    expect(text).toContain('*Total: $10.500.005.000*');
  });
});

describe('summaryOf with a limit far beyond the usual one', () => {
  it('still shortens the names when there is no room for them', () => {
    const items = Array.from({ length: 230 }, () => ({
      ...burger,
      quantity: 1,
      unitPrice: 10_000_000,
    }));

    expect(summaryOf({ ...content, items }).text.split('\n')[0]).toBe('1 × …: $10.004.000');
  });
});

describe('fingerprintOf', () => {
  const fingerprint = fingerprintOf(content, null);

  it('is the same for the same content', () => {
    expect(fingerprintOf(structuredClone(content), null)).toBe(fingerprint);
  });

  it.each<[string, OrderContent]>([
    ['quantity', { ...content, items: [{ ...burger, quantity: 3 }, fries] }],
    ['price', { ...content, items: [{ ...burger, unitPrice: 22_050 }, fries] }],
    ['name', { ...content, items: [{ ...burger, name: 'Hamburguesa doble' }, fries] }],
    ['modifiers', { ...content, items: [{ ...burger, modifiers: [] }, fries] }],
    ['notes', { ...content, items: [{ ...burger, notes: '' }, fries] }],
    ['number of dishes', { ...content, items: [burger] }],
    ['address', { ...content, address: 'Calle 9 # 9-9' }],
    ['zone', { ...content, deliveryZoneId: burger.productId }],
    ['fee', { ...content, deliveryFee: 6_000 }],
    ['payment method', { ...content, paymentMethod: 'nequi' }],
  ])('T-17 is another one with another %s', (_name, other) => {
    expect(fingerprintOf(other, null)).not.toBe(fingerprint);
  });

  it('T-17 is another one if it changes an order', () => {
    expect(fingerprintOf(content, fries.productId)).not.toBe(fingerprint);
  });
});
