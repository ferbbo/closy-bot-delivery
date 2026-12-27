import { describe, expect, it } from '@jest/globals';

import type { OrderStatus } from '../../platform/database/generated/enums.js';
import {
  initialStatusOf,
  isStopped,
  mayMove,
  type OrderFacts,
  rulesOf,
} from './order-lifecycle.js';

const facts = (changes: Partial<OrderFacts> = {}): OrderFacts => ({
  status: 'confirmed',
  paymentStatus: 'pending',
  total: 67_000,
  approvalThreshold: 300_000,
  prepaymentDemanded: false,
  ...changes,
});

describe('initialStatusOf', () => {
  it.each([
    { total: 300_000, prepaymentDemanded: false, status: 'confirmed' },
    { total: 300_001, prepaymentDemanded: false, status: 'pending_approval' },
    { total: 1, prepaymentDemanded: true, status: 'pending_approval' },
  ])('T-18 $total with prepayment $prepaymentDemanded is $status', ({ status, ...order }) => {
    expect(initialStatusOf({ ...order, approvalThreshold: 300_000 })).toBe(status);
  });
});

describe('rulesOf', () => {
  /** Copied from docs/modelo-de-datos.md (D-12). */
  it.each<[status: OrderStatus, staff: OrderStatus[], customerCancels: boolean]>([
    ['pending_approval', ['confirmed', 'rejected', 'cancelled'], true],
    ['confirmed', ['preparing', 'rejected', 'cancelled'], true],
    ['preparing', ['on_the_way', 'cancelled'], false],
    ['on_the_way', ['delivered'], false],
    ['delivered', [], false],
    ['cancelled', [], false],
    ['rejected', [], false],
  ])('T-19 says who may move it from %s', (status, staffMoves, customerCancels) => {
    const block = customerCancels ? null : 'too_late';

    expect(rulesOf(facts({ status }))).toMatchObject({
      staffMoves,
      cancellationBlock: block,
      modificationBlock: block,
    });
  });

  it.each([
    { paymentStatus: 'receipt_received', cancellationBlock: null },
    { paymentStatus: 'paid', cancellationBlock: 'paid' },
  ] as const)(
    'F-07 F-23 with $paymentStatus, a person changes it',
    ({ paymentStatus, cancellationBlock }) => {
      expect(rulesOf(facts({ paymentStatus }))).toMatchObject({
        cancellationBlock,
        modificationBlock: 'payment_started',
      });
      // What is already being cooked is late before anything else.
      expect(rulesOf(facts({ paymentStatus, status: 'preparing' }))).toMatchObject({
        cancellationBlock: 'too_late',
        modificationBlock: 'too_late',
      });
    },
  );

  it.each([
    { total: 300_001, prepaymentDemanded: false, hold: 'large_order' },
    { total: 300_001, prepaymentDemanded: true, hold: 'large_order' },
    { total: 300_000, prepaymentDemanded: true, hold: 'prepayment' },
    // It was large when it was created, and only a person approves it.
    { total: 300_000, prepaymentDemanded: false, hold: 'large_order' },
  ])(
    'waits for $hold with $total and prepayment $prepaymentDemanded',
    ({ total, prepaymentDemanded, hold }) => {
      const order = facts({ status: 'pending_approval', total, prepaymentDemanded });

      expect(rulesOf(order)).toMatchObject({ hold, modificationLimit: null });
      expect(rulesOf({ ...order, status: 'confirmed' })).toMatchObject({
        hold: null,
        modificationLimit: 300_000,
      });
    },
  );
});

describe('mayMove', () => {
  it.each<[from: OrderStatus, to: OrderStatus, staff: boolean, customer: boolean]>([
    ['confirmed', 'preparing', true, false],
    ['confirmed', 'cancelled', true, true],
    ['confirmed', 'delivered', false, false],
    ['preparing', 'cancelled', true, false],
    ['delivered', 'cancelled', false, false],
  ])('T-19 from %s to %s: a person %s, the customer %s', (from, to, staff, customer) => {
    expect(mayMove(from, to, 'staff')).toBe(staff);
    expect(mayMove(from, to, 'customer')).toBe(customer);
    // The system only creates orders.
    expect(mayMove(from, to, 'system')).toBe(false);
  });
});

describe('isStopped', () => {
  it('is one that ended without being delivered', () => {
    const all: OrderStatus[] = ['confirmed', 'on_the_way', 'delivered', 'cancelled', 'rejected'];

    expect(all.filter(isStopped)).toEqual(['cancelled', 'rejected']);
  });
});
