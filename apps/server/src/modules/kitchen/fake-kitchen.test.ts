import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { describeKitchenContract } from '../../../test/support/contracts/kitchen-contract.js';
import { contextWithoutDatabase } from '../../../test/support/restaurant-context.js';
import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import { FakeKitchen } from './fake-kitchen.js';
import type { KitchenTicket } from './kitchen.js';

const newTicket = (): KitchenTicket => ({
  orderId: randomUUID(),
  orderCode: 'A1',
  items: [{ name: 'Hamburguesa', quantity: 2, modifiers: ['Queso'], notes: 'Sin cebolla' }],
  address: 'Calle 1 # 2-3',
  total: 51_000,
  paymentMethod: 'cash',
});

describeKitchenContract('FakeKitchen', () => {
  const alerts = new FakePanelAlerts();
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const kitchen = new FakeKitchen(alerts, clock);
  return Promise.resolve({
    ...fakeHarness,
    kitchen,
    alerts,
    clock,
    createStaffUser: () => Promise.resolve(randomUUID()),
    createOrder: () => Promise.resolve(newTicket()),
    countTickets: (restaurantId, orderId) =>
      Promise.resolve(
        kitchen.tickets.filter(
          (published) =>
            published.restaurantId === restaurantId && published.ticket.orderId === orderId,
        ).length,
      ),
  });
});

describe('FakeKitchen', () => {
  it('keeps each ticket as it was when it arrived', async () => {
    const kitchen = new FakeKitchen();
    const context = contextWithoutDatabase(randomUUID());
    const ticket = newTicket();

    await kitchen.publish(context, ticket);
    ticket.total = 60_000;
    expect(kitchen.tickets[0]?.ticket.total).toBe(51_000);

    await kitchen.update(context, ticket);
    ticket.total = 70_000;
    expect(kitchen.tickets[0]?.ticket.total).toBe(60_000);
  });
});
