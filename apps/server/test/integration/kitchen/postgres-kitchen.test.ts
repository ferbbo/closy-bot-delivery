import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { Kitchen, type KitchenTicket } from '../../../src/modules/kitchen/kitchen.js';
import { KitchenModule } from '../../../src/modules/kitchen/kitchen.module.js';
import { PanelDestination } from '../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../src/modules/kitchen/postgres-kitchen.js';
import { TicketDestination } from '../../../src/modules/kitchen/ticket-destination.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PANEL_ALERTS_CHANNEL, PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../src/platform/alerts/postgres-panel-alerts.js';
import { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { describeKitchenContract } from '../../support/contracts/kitchen-contract.js';
import { createConversation, createRestaurant, createStaffUser } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

/** An order that nobody has published: the one of the fixtures already has its ticket. */
async function createUnpublishedOrder(context: RestaurantContext): Promise<KitchenTicket> {
  const { tx, restaurantId } = context;
  const { customerId, conversationId } = await createConversation(context);
  const cart = await tx.cart.create({ data: { restaurantId, conversationId } });
  const zone = await tx.deliveryZone.create({ data: { restaurantId, name: 'Centro', fee: 5_000 } });
  const order = await tx.order.create({
    data: {
      restaurantId,
      customerId,
      conversationId,
      cartId: cart.id,
      deliveryZoneId: zone.id,
      code: 'A1',
      status: 'confirmed',
      paymentMethod: 'cash',
      address: 'Calle 1 # 2-3',
      deliveryFee: 5_000,
      subtotal: 46_000,
      total: 51_000,
      takenBy: 'bot',
    },
  });
  return {
    orderId: order.id,
    orderCode: order.code,
    items: [{ name: 'Hamburguesa', quantity: 2, modifiers: ['Queso'], notes: 'Sin cebolla' }],
    address: order.address,
    total: order.total,
    paymentMethod: order.paymentMethod,
  };
}

/** What is really stored, of any restaurant and destination. */
async function storedTickets(db: TestDatabase, orderId: string) {
  const { rows } = await db.owner.query<{
    restaurantId: string;
    destination: string;
    seenBy: string | null;
    seenAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }>(
    `SELECT restaurant_id AS "restaurantId", destination, seen_by_staff_user_id AS "seenBy",
       seen_at AS "seenAt", created_at AS "createdAt", updated_at AS "updatedAt"
     FROM kitchen_tickets WHERE order_id = $1 ORDER BY destination`,
    [orderId],
  );
  return rows;
}

describeKitchenContract('PostgresKitchen', async () => {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  return {
    kitchen: new PostgresKitchen(new PanelDestination(alerts), clock),
    alerts,
    clock,
    createStaffUser: (restaurantId) => createStaffUser(db.owner, restaurantId),
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    createOrder: (restaurantId) => db.database.withRestaurant(restaurantId, createUnpublishedOrder),
    countTickets: async (restaurantId, orderId) =>
      (await storedTickets(db, orderId)).filter((row) => row.restaurantId === restaurantId).length,
    close: () => db.drop(),
  };
});

describe('PostgresKitchen', () => {
  const publishedAt = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(publishedAt);
  const kitchen = new PostgresKitchen(new PanelDestination(new PostgresPanelAlerts()), clock);
  const received: unknown[] = [];
  let db: TestDatabase;
  let restaurantId: string;
  let staffUserId: string;
  let ticket: KitchenTicket;

  beforeAll(async () => {
    db = await createTestDatabase();
    db.app.on('notification', ({ payload }) => received.push(JSON.parse(payload ?? 'null')));
    await db.app.query(`LISTEN ${PANEL_ALERTS_CHANNEL}`);
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(publishedAt);
    ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
    ticket = await inRestaurant(createUnpublishedOrder);
    received.length = 0;
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const publish = (to: Kitchen = kitchen) => inRestaurant((context) => to.publish(context, ticket));

  /** Postgres delivers what is waiting before it answers a query of the listening connection. */
  const arrivedAlerts = async () => {
    await db.app.query('SELECT 1');
    return received;
  };

  it('is what the processes receive when they ask for the kitchen, with the panel behind', async () => {
    const alerts = new FakePanelAlerts();
    const module = await Test.createTestingModule({ imports: [KitchenModule] })
      .useMocker((token) => (token === Clock ? clock : token === PanelAlerts ? alerts : undefined))
      .compile();
    const provided = module.get(Kitchen);

    expect(provided).toBeInstanceOf(PostgresKitchen);
    await publish(provided);
    expect(await storedTickets(db, ticket.orderId)).toMatchObject([{ destination: 'panel' }]);
    expect(alerts.published).toHaveLength(1);
  });

  it('publishes for the panel, and the alert arrives when the transaction commits', async () => {
    await inRestaurant(async (context) => {
      await kitchen.publish(context, ticket);
      expect(await arrivedAlerts()).toEqual([]);
    });

    expect(await storedTickets(db, ticket.orderId)).toEqual([
      {
        restaurantId,
        destination: 'panel',
        seenBy: null,
        seenAt: null,
        createdAt: publishedAt,
        updatedAt: publishedAt,
      },
    ]);
    expect(await arrivedAlerts()).toEqual([
      { restaurantId, alert: { kind: 'kitchen_ticket_published', orderId: ticket.orderId } },
    ]);
  });

  it('leaves neither ticket nor alert if the transaction is undone, and can publish later', async () => {
    const undone = inRestaurant(async (context) => {
      await kitchen.publish(context, ticket);
      await kitchen.update(context, ticket);
      throw new Error('Se deshace');
    });

    await expect(undone).rejects.toThrow('Se deshace');
    expect(await storedTickets(db, ticket.orderId)).toEqual([]);
    expect(await arrivedAlerts()).toEqual([]);
    expect(await publish()).toEqual({ created: true });
  });

  it('waits for the one publishing the same order, and publishes if that one is undone', async () => {
    let second: Promise<{ created: boolean }> | undefined;
    const first = inRestaurant(async (context) => {
      await kitchen.publish(context, ticket);
      second = publish();
      // It has to be waiting for this transaction before this one is undone.
      await untilSomeoneWaits();
      throw new Error('Se deshace');
    });

    await expect(first).rejects.toThrow('Se deshace');
    expect(await second).toEqual({ created: true });
    expect(await storedTickets(db, ticket.orderId)).toHaveLength(1);
    expect(await arrivedAlerts()).toHaveLength(1);
  });

  it('changes only the date of the ticket when the order changes', async () => {
    await publish();
    const seenAt = new Date('2026-12-28T00:31:00Z');
    await db.owner.query(
      'UPDATE kitchen_tickets SET seen_by_staff_user_id = $2, seen_at = $3 WHERE order_id = $1',
      [ticket.orderId, staffUserId, seenAt],
    );

    clock.advance(120_000);
    await inRestaurant((context) => kitchen.update(context, ticket));

    // Who saw it stays: a change after that date is one that nobody has seen.
    expect(await storedTickets(db, ticket.orderId)).toEqual([
      {
        restaurantId,
        destination: 'panel',
        seenBy: staffUserId,
        seenAt,
        createdAt: publishedAt,
        updatedAt: new Date('2026-12-28T00:32:00Z'),
      },
    ]);
  });

  it('keeps the date of the first publication when the order is published again', async () => {
    await publish();
    clock.advance(60_000);

    expect(await publish()).toEqual({ created: false });
    expect(await storedTickets(db, ticket.orderId)).toMatchObject([
      { createdAt: publishedAt, updatedAt: publishedAt },
    ]);
  });

  it('keeps what the transaction already did when the order was published before', async () => {
    await publish();

    const again = await inRestaurant(async (context) => {
      const where = { id: ticket.orderId };
      await context.tx.order.update({ where, data: { address: 'Calle 9 # 8-7' } });
      return kitchen.publish(context, ticket);
    });

    expect(again).toEqual({ created: false });
    // A key violation inside would undo the change of the order, and nobody would see an error.
    const { rows } = await db.owner.query('SELECT address FROM orders WHERE id = $1', [
      ticket.orderId,
    ]);
    expect(rows).toEqual([{ address: 'Calle 9 # 8-7' }]);
  });

  it('touches only the ticket of that order', async () => {
    await publish();
    const { restaurantId: otherRestaurantId } = await createRestaurant(db.owner);
    const other = await db.database.withRestaurant(otherRestaurantId, async (context) => {
      const created = await createUnpublishedOrder(context);
      await kitchen.publish(context, created);
      return created;
    });

    clock.advance(60_000);
    await inRestaurant((context) => kitchen.update(context, ticket));

    expect(await storedTickets(db, other.orderId)).toMatchObject([{ updatedAt: publishedAt }]);
  });

  it('does not publish the order of another restaurant', async () => {
    const { restaurantId: otherRestaurantId } = await createRestaurant(db.owner);

    await expect(
      db.database.withRestaurant(otherRestaurantId, (context) => kitchen.publish(context, ticket)),
    ).rejects.toThrow();

    expect(await storedTickets(db, ticket.orderId)).toEqual([]);
    expect(await arrivedAlerts()).toEqual([]);
  });

  it('does not take as seen a change that was still being written', async () => {
    await publish();
    let seen: Promise<unknown> | undefined;
    await inRestaurant(async (context) => {
      await kitchen.update(context, ticket);
      seen = inRestaurant((other) =>
        kitchen.markSeen(other, { orderId: ticket.orderId, version: publishedAt, staffUserId }),
      );
      await untilSomeoneWaits();
    });

    expect(await seen).toEqual({ outcome: 'outdated' });
    expect(await storedTickets(db, ticket.orderId)).toMatchObject([{ seenBy: null, seenAt: null }]);
  });

  describe('with another destination', () => {
    class OtherDestination extends TicketDestination {
      readonly kind = 'pos';
      readonly delivered: { event: string; ticket: KitchenTicket }[] = [];

      published(_context: RestaurantContext, received: KitchenTicket): Promise<void> {
        this.delivered.push({ event: 'published', ticket: received });
        return Promise.resolve();
      }

      updated(_context: RestaurantContext, received: KitchenTicket): Promise<void> {
        this.delivered.push({ event: 'updated', ticket: received });
        return Promise.resolve();
      }

      seen(): Promise<void> {
        return Promise.resolve();
      }
    }

    it('hands over the complete order, once for each publication or change', async () => {
      const destination = new OtherDestination();
      const other = new PostgresKitchen(destination, clock);
      const changed = { ...ticket, total: 60_000 };

      await inRestaurant((context) => other.update(context, ticket));
      await publish(other);
      await publish(other);
      await inRestaurant((context) => other.update(context, changed));

      expect(destination.delivered).toEqual([
        { event: 'published', ticket },
        { event: 'updated', ticket: changed },
      ]);
    });

    it('keeps one ticket for each destination, and each one changes only its own', async () => {
      const other = new PostgresKitchen(new OtherDestination(), clock);

      expect(await publish()).toEqual({ created: true });
      expect(await publish(other)).toEqual({ created: true });
      clock.advance(60_000);
      await inRestaurant((context) => other.update(context, ticket));

      expect(await storedTickets(db, ticket.orderId)).toMatchObject([
        { destination: 'panel', updatedAt: publishedAt },
        { destination: 'pos', updatedAt: clock.now() },
      ]);
    });

    it('undoes the ticket if the destination fails', async () => {
      class FailingDestination extends OtherDestination {
        override published(): Promise<void> {
          return Promise.reject(new Error('No se pudo entregar'));
        }
      }

      await expect(publish(new PostgresKitchen(new FailingDestination(), clock))).rejects.toThrow(
        'No se pudo entregar',
      );
      expect(await storedTickets(db, ticket.orderId)).toEqual([]);
    });
  });

  async function untilSomeoneWaits(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rowCount } = await db.owner.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (rowCount) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Nadie quedó esperando');
  }
});
