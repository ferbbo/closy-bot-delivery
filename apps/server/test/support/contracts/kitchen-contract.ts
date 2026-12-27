import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Kitchen, KitchenTicket } from '../../../src/modules/kitchen/kitchen.js';
import type { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { ContractHarness } from './harness.js';

export interface KitchenHarness extends ContractHarness {
  kitchen: Kitchen;
  /** The ones the kitchen publishes to. */
  alerts: FakePanelAlerts;
  /** What the kitchen needs of an order that exists and has not been published. */
  createOrder: (restaurantId: string) => Promise<KitchenTicket>;
  countTickets: (restaurantId: string, orderId: string) => Promise<number>;
}

/** What every implementation of `Kitchen` must meet. */
export function describeKitchenContract(name: string, create: () => Promise<KitchenHarness>): void {
  describe(`contract of the kitchen: ${name}`, () => {
    let harness: KitchenHarness;
    let restaurantId: string;
    let ticket: KitchenTicket;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      ticket = await harness.createOrder(restaurantId);
    });

    const publish = () =>
      harness.inRestaurant(restaurantId, (context) => harness.kitchen.publish(context, ticket));

    const update = (inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.kitchen.update(context, { ...ticket, total: ticket.total + 1_000 }),
      );

    const alertsOfOrder = () =>
      harness.alerts.published.filter(
        ({ alert }) => 'orderId' in alert && alert.orderId === ticket.orderId,
      );

    const alert = (kind: 'kitchen_ticket_published' | 'kitchen_ticket_updated') => ({
      restaurantId,
      alert: { kind, orderId: ticket.orderId },
    });

    it('publishes the ticket and alerts the panel', async () => {
      expect(await publish()).toEqual({ created: true });

      expect(await harness.countTickets(restaurantId, ticket.orderId)).toBe(1);
      expect(alertsOfOrder()).toEqual([alert('kitchen_ticket_published')]);
    });

    it('publishes one ticket and one alert per order, also in parallel', async () => {
      const both = await Promise.all([publish(), publish()]);

      expect(both.map(({ created }) => created).sort()).toEqual([false, true]);
      expect(await publish()).toEqual({ created: false });
      expect(await harness.countTickets(restaurantId, ticket.orderId)).toBe(1);
      expect(alertsOfOrder()).toEqual([alert('kitchen_ticket_published')]);
    });

    it('updates the same ticket, with an alert for each change', async () => {
      await publish();

      expect(await update()).toEqual({ updated: true });
      expect(await update()).toEqual({ updated: true });

      expect(await harness.countTickets(restaurantId, ticket.orderId)).toBe(1);
      expect(alertsOfOrder()).toEqual([
        alert('kitchen_ticket_published'),
        alert('kitchen_ticket_updated'),
        alert('kitchen_ticket_updated'),
      ]);
    });

    it('does not create a ticket by updating one that was never published', async () => {
      expect(await update()).toEqual({ updated: false });

      expect(await harness.countTickets(restaurantId, ticket.orderId)).toBe(0);
      expect(alertsOfOrder()).toEqual([]);
    });

    it('does not touch the ticket of another restaurant', async () => {
      await publish();

      expect(await update(await harness.createRestaurant())).toEqual({ updated: false });
      expect(alertsOfOrder()).toEqual([alert('kitchen_ticket_published')]);
    });
  });
}
