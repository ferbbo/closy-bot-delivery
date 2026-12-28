import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Kitchen, KitchenTicket } from '../../../src/modules/kitchen/kitchen.js';
import type { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { PanelAlert } from '../../../src/platform/alerts/panel-alerts.js';
import type { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { ContractHarness } from './harness.js';

export interface KitchenHarness extends ContractHarness {
  kitchen: Kitchen;
  /** The ones the kitchen publishes to. */
  alerts: FakePanelAlerts;
  /** The one of the kitchen. */
  clock: FakeClock;
  createStaffUser: (restaurantId: string) => Promise<string>;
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

    const alert = (kind: Extract<PanelAlert['kind'], `kitchen_${string}`>) => ({
      restaurantId,
      alert: { kind, orderId: ticket.orderId },
    });

    const states = (orderIds = [ticket.orderId], inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) => harness.kitchen.statesOf(context, orderIds));

    /** The only ticket of the test. */
    const state = async () => {
      const [only] = await states();
      if (!only) {
        throw new Error('El pedido no tiene comanda');
      }
      return only;
    };

    const markSeen = (staffUserId: string, version: Date, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.kitchen.markSeen(context, { orderId: ticket.orderId, version, staffUserId }),
      );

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

    describe('what the screen of the kitchen shows', () => {
      let staffUserId: string;

      beforeEach(async () => {
        staffUserId = await harness.createStaffUser(restaurantId);
      });

      it('says that nobody has seen a new ticket', async () => {
        const now = harness.clock.now();
        await publish();

        expect(await states()).toEqual([
          {
            orderId: ticket.orderId,
            publishedAt: now,
            updatedAt: now,
            seen: null,
            isPending: true,
          },
        ]);
      });

      it('leaves out the orders without a ticket and the ones of another restaurant', async () => {
        expect(await states()).toEqual([]);
        await publish();

        expect(await states([])).toEqual([]);
        expect(await states([ticket.orderId], await harness.createRestaurant())).toEqual([]);
      });

      it('remembers who saw it, and tells the other screens once', async () => {
        await publish();
        const { updatedAt } = await state();
        harness.clock.advance(5_000);
        const seenAt = harness.clock.now();

        expect(await markSeen(staffUserId, updatedAt)).toEqual({ outcome: 'seen' });
        harness.clock.advance(5_000);
        const other = await harness.createStaffUser(restaurantId);
        expect(await markSeen(other, updatedAt)).toEqual({ outcome: 'already_seen' });

        expect(await state()).toMatchObject({
          updatedAt,
          seen: { staffUserId, at: seenAt },
          isPending: false,
        });
        expect(alertsOfOrder()).toEqual([
          alert('kitchen_ticket_published'),
          alert('kitchen_ticket_seen'),
        ]);
      });

      it('lets one of two that see it at once be the one', async () => {
        await publish();
        const { updatedAt } = await state();
        const other = await harness.createStaffUser(restaurantId);

        const both = await Promise.all([
          markSeen(staffUserId, updatedAt),
          markSeen(other, updatedAt),
        ]);

        expect(both.map(({ outcome }) => outcome).sort()).toEqual(['already_seen', 'seen']);
        expect(alertsOfOrder()).toHaveLength(2);
      });

      it('is pending again after a change, also one of the same instant', async () => {
        await publish();
        const first = await state();
        await markSeen(staffUserId, first.updatedAt);

        await update();

        const changed = await state();
        expect(changed).toMatchObject({ seen: { staffUserId }, isPending: true });
        expect(changed.updatedAt.getTime()).toBeGreaterThan(first.updatedAt.getTime());
        expect(await markSeen(staffUserId, changed.updatedAt)).toEqual({ outcome: 'seen' });
        expect(await state()).toMatchObject({ isPending: false });
      });

      it('is pending after a change whose clock runs behind the one that saw it', async () => {
        await publish();
        const { updatedAt } = await state();
        harness.clock.advance(60_000);
        await markSeen(staffUserId, updatedAt);

        harness.clock.advance(-30_000);
        await update();

        expect(await state()).toMatchObject({ isPending: true });
      });

      it('does not take as seen a change that the screen did not show', async () => {
        await publish();
        const { updatedAt: shown } = await state();
        await update();

        expect(await markSeen(staffUserId, shown)).toEqual({ outcome: 'outdated' });

        expect(await state()).toMatchObject({ seen: null, isPending: true });
        expect(alertsOfOrder()).toEqual([
          alert('kitchen_ticket_published'),
          alert('kitchen_ticket_updated'),
        ]);
      });

      it('does not find a ticket that was never published nor one of another restaurant', async () => {
        const version = harness.clock.now();
        expect(await markSeen(staffUserId, version)).toEqual({ outcome: 'not_found' });

        await publish();
        const otherRestaurantId = await harness.createRestaurant();
        const stranger = await harness.createStaffUser(otherRestaurantId);
        expect(await markSeen(stranger, version, otherRestaurantId)).toEqual({
          outcome: 'not_found',
        });
        expect(await state()).toMatchObject({ seen: null });
      });
    });
  });
}
