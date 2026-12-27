import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import type { Cart } from '../../../src/modules/cart/cart.js';
import { PostgresCarts } from '../../../src/modules/cart/postgres-carts.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import type { Kitchen } from '../../../src/modules/kitchen/kitchen.js';
import { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import { PanelDestination } from '../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../src/modules/kitchen/postgres-kitchen.js';
import type { FakeOrderEvent } from '../../../src/modules/orders/fake-orders.js';
import { type NewOrder, Orders, totalsOf } from '../../../src/modules/orders/orders.js';
import type { OrderContent, TransitionRequest } from '../../../src/modules/orders/orders.js';
import { OrdersModule } from '../../../src/modules/orders/orders.module.js';
import { PostgresOrders } from '../../../src/modules/orders/postgres-orders.js';
import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PANEL_ALERTS_CHANNEL, PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../src/platform/alerts/postgres-panel-alerts.js';
import { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../../src/platform/logging/log-writer.js';
import { exampleCatalog } from '../../support/contracts/example-catalog.js';
import { describeOrdersContract } from '../../support/contracts/orders-contract.js';
import { type Draft, exampleContent, newTurn } from '../../support/contracts/orders-harness.js';
import { loadCatalog } from '../support/catalog.js';
import {
  configureRestaurant,
  createConversation,
  createRestaurant,
  createStaffUser,
} from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

let lastPhone = 573_200_000_000;
const newPhone = () => (lastPhone += 1).toString();

function loggerTo(lines: string[], clock: Clock): AppLogger {
  const write = (line: string) => lines.push(line);
  return new AppLogger(new LogWriter({ clock, level: 'debug', json: true, secrets: [], write }));
}

/** The dishes and the zone that the contents of the tests name. */
async function createMenu(db: TestDatabase, restaurantId: string): Promise<OrderContent> {
  return db.database.withRestaurant(restaurantId, async ({ tx }) => {
    const product = (name: string, price: number) =>
      tx.product.create({ data: { restaurantId, name, price, category: 'Platos' } });
    const { id: burgerId } = await product('Hamburguesa', 24_000);
    const { id: friesId } = await product('Papas', 8_000);
    const { id: zoneId } = await tx.deliveryZone.create({
      data: { restaurantId, name: 'Centro', fee: 5_000 },
    });
    return exampleContent({ burgerId, cheeseId: randomUUID(), friesId, zoneId });
  });
}

/** A cart as `cart` leaves it when it is confirmed: closed. */
async function createDraft(
  db: TestDatabase,
  restaurantId: string,
  content: OrderContent,
  customer?: { customerId: string; conversationId: string },
): Promise<Draft> {
  return db.database.withRestaurant(restaurantId, async (context) => {
    const { customerId, conversationId } =
      customer ?? (await createConversation(context, newPhone()));
    const { id: cartId } = await context.tx.cart.create({
      data: { restaurantId, conversationId, closedAt: new Date() },
    });
    return { cartId, customerId, conversationId, content };
  });
}

interface StoredEvent {
  kind: 'transition' | 'modification' | 'payment';
  from: string | null;
  to: string | null;
  fromPayment: string | null;
  toPayment: string | null;
  actor: 'system' | 'customer' | 'staff';
  staffUserId: string | null;
  detail: Record<string, unknown>;
  createdAt: Date;
}

/** What is really stored, without the row policies. */
async function storedEvents(db: TestDatabase, orderId: string): Promise<StoredEvent[]> {
  const { rows } = await db.owner.query<StoredEvent>(
    `SELECT kind, from_status AS from, to_status AS to, from_payment_status AS "fromPayment",
       to_payment_status AS "toPayment", actor, staff_user_id AS "staffUserId", detail,
       created_at AS "createdAt"
     FROM order_events WHERE order_id = $1 ORDER BY sequence`,
    [orderId],
  );
  return rows;
}

function eventOf({ kind, actor, staffUserId, ...event }: StoredEvent): FakeOrderEvent {
  const by = actor === 'staff' ? { kind: actor, staffUserId: staffUserId ?? '' } : { kind: actor };
  switch (kind) {
    case 'modification':
      return { kind, by };
    case 'transition':
      return { kind, from: event.from, to: event.to, by } as FakeOrderEvent;
    case 'payment':
      return { kind, from: event.fromPayment, to: event.toPayment, by } as FakeOrderEvent;
  }
}

describeOrdersContract('PostgresOrders', async () => {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  const kitchen = new FakeKitchen(alerts);
  const outbox = new FakeOutbox(alerts);
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const menus = new Map<string, OrderContent>();
  return {
    orders: new PostgresOrders(kitchen, outbox, alerts, clock, loggerTo([], clock)),
    kitchen,
    outbox,
    alerts,
    clock,
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    configure: (restaurantId, settings) => configureRestaurant(db.owner, restaurantId, settings),
    createStaffUser: (restaurantId) => createStaffUser(db.owner, restaurantId),
    createDraft: async (restaurantId, customer) => {
      const content = menus.get(restaurantId) ?? (await createMenu(db, restaurantId));
      menus.set(restaurantId, content);
      return createDraft(db, restaurantId, content, customer);
    },
    historyOf: async (_restaurantId, orderId) => (await storedEvents(db, orderId)).map(eventOf),
    close: () => db.drop(),
  };
});

/** It chooses the codes it is told to, and then the usual ones. */
class OrdersWithChosenCodes extends PostgresOrders {
  codes: string[] = [];
  attempts: number[] = [];

  protected override newCode(attempt: number): string {
    this.attempts.push(attempt);
    return this.codes.shift() ?? super.newCode(attempt);
  }
}

/** With the real outbox, kitchen and alerts, which the contract does not use. */
describe('PostgresOrders', () => {
  const now = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(now);
  const alerts = new PostgresPanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const lines: string[] = [];
  const received: unknown[] = [];
  let orders: OrdersWithChosenCodes;
  let db: TestDatabase;
  let restaurantId: string;
  let staffUserId: string;
  let draft: Draft;

  const ordersWith = (cook: Kitchen) =>
    new OrdersWithChosenCodes(cook, outbox, alerts, clock, loggerTo(lines, clock));

  beforeAll(async () => {
    db = await createTestDatabase();
    db.app.on('notification', ({ payload }) => received.push(JSON.parse(payload ?? 'null')));
    await db.app.query(`LISTEN ${PANEL_ALERTS_CHANNEL}`);
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(now);
    orders = ordersWith(kitchen);
    ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
    draft = await createDraft(db, restaurantId, await createMenu(db, restaurantId));
    lines.length = 0;
    received.length = 0;
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const staff = () => ({ kind: 'staff', staffUserId }) as const;
  const customer = () => ({ kind: 'customer', customerId: draft.customerId }) as const;
  const nextDraft = () => createDraft(db, restaurantId, draft.content, draft);
  const holdEverything = () =>
    configureRestaurant(db.owner, restaurantId, { approvalThreshold: 0 });

  const createIn = (
    context: RestaurantContext,
    { takenBy = { kind: 'bot', turn: newTurn() }, ...order }: Draft & Partial<NewOrder> = draft,
  ) => orders.create(context, { ...order, takenBy });
  const create = async (order?: Draft & Partial<NewOrder>) =>
    (await inRestaurant((context) => createIn(context, order))).order;
  const transition = (request: TransitionRequest) =>
    inRestaurant((context) => orders.transition(context, request));
  const modifyIn = (context: RestaurantContext, orderId: string, content: OrderContent) =>
    orders.modify(context, {
      orderId,
      customerId: draft.customerId,
      content,
      turn: newTurn(),
    });
  const get = (orderId: string) => inRestaurant((context) => orders.get(context, orderId));

  /** The example without its fries: 59.000 in total. */
  const smaller = (): OrderContent => ({
    ...draft.content,
    items: draft.content.items.slice(0, 1),
  });

  /** Every row that an order may leave, of this restaurant. */
  const count = async () => {
    const { rows } = await db.owner.query<Record<string, number>>(
      `SELECT ${[
        'orders',
        'order_items',
        'order_events',
        'kitchen_tickets',
        'outbox_messages',
        'messages',
      ]
        .map((table) => `(SELECT count(*)::int FROM ${table} WHERE restaurant_id = $1) AS ${table}`)
        .join(', ')}`,
      [restaurantId],
    );
    return rows[0];
  };

  const thread = async () => {
    const { rows } = await db.owner.query<{
      text: string;
      author: string;
      turnId: string | null;
      key: string;
    }>(
      `SELECT o.text, m.author, m.turn_id AS "turnId", o.idempotency_key AS key
       FROM outbox_messages o JOIN messages m ON m.id = o.message_id
       WHERE o.conversation_id = $1 ORDER BY o.sequence`,
      [draft.conversationId],
    );
    return rows;
  };
  const texts = async () => (await thread()).map(({ text }) => text);

  /** Postgres delivers what is waiting before it answers a query of the listening connection. */
  const arrivedAlerts = async () => {
    await db.app.query('SELECT 1');
    return received;
  };

  const markPaid = (orderId: string) =>
    db.owner.query(
      `UPDATE orders SET payment_status = 'paid', paid_with = 'nequi', paid_at = $2,
         paid_by_staff_user_id = $3 WHERE id = $1`,
      [orderId, now, staffUserId],
    );

  const undone = async (work: (context: RestaurantContext) => Promise<unknown>) => {
    await expect(
      inRestaurant(async (context) => {
        await work(context);
        throw new Error('se deshace');
      }),
    ).rejects.toThrow('se deshace');
  };

  async function untilWaiting(sessions = 1): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rowCount } = await db.owner.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if ((rowCount ?? 0) >= sessions) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Nadie quedó esperando');
  }

  it('is what the processes receive when they ask for the orders', async () => {
    const provided = new Map<unknown, unknown>([
      [Clock, clock],
      [PanelAlerts, alerts],
      [AppLogger, loggerTo([], clock)],
    ]);
    const module = await Test.createTestingModule({ imports: [OrdersModule] })
      .useMocker((token) => provided.get(token))
      .compile();

    expect(module.get(Orders)).toBeInstanceOf(PostgresOrders);
  });

  describe('what is stored', () => {
    it('S13 copies everything the customer confirmed, and that it need not be paid first', async () => {
      const { id, code } = await create();

      const { rows } = await db.owner.query('SELECT * FROM orders WHERE id = $1', [id]);
      expect(rows).toEqual([
        {
          id,
          restaurant_id: restaurantId,
          code,
          customer_id: draft.customerId,
          conversation_id: draft.conversationId,
          cart_id: draft.cartId,
          status: 'confirmed',
          payment_method: 'cash',
          address: 'Calle 1 # 2-3, Centro',
          delivery_zone_id: draft.content.deliveryZoneId,
          delivery_fee: 5_000,
          subtotal: 62_000,
          total: 67_000,
          taken_by: 'bot',
          payment_status: 'pending',
          paid_with: null,
          paid_at: null,
          paid_by_staff_user_id: null,
          receipt_message_id: null,
          created_at: now,
          updated_at: now,
        },
      ]);
      expect(code).toMatch(/^[FHKLMRX]\d{3,}$/);
      const { rows: items } = await db.owner.query(
        `SELECT position, product_id AS "productId", name, unit_price AS "unitPrice", quantity,
           modifiers, notes
         FROM order_items WHERE order_id = $1 ORDER BY position`,
        [id],
      );
      expect(items).toEqual(draft.content.items.map((item, position) => ({ position, ...item })));
      expect(await storedEvents(db, id)).toEqual([
        {
          kind: 'transition',
          from: null,
          to: 'confirmed',
          fromPayment: null,
          toPayment: null,
          actor: 'system',
          staffUserId: null,
          detail: { prepaymentDemanded: false },
          createdAt: now,
        },
      ]);
    });

    it('keeps the menu of that moment', async () => {
      const order = await create();
      await db.owner.query(
        `UPDATE products SET name = 'Otro', price = 1 WHERE restaurant_id = $1`,
        [restaurantId],
      );

      expect(await get(order.id)).toEqual(order);
    });

    it('a change replaces the dishes and says how much the total moved', async () => {
      const { id } = await create();
      clock.advance(60_000);

      await inRestaurant((context) => modifyIn(context, id, smaller()));

      expect(await get(id)).toMatchObject({ ...smaller(), subtotal: 54_000, total: 59_000 });
      expect((await storedEvents(db, id)).at(-1)).toMatchObject({
        kind: 'modification',
        from: null,
        to: null,
        actor: 'customer',
        detail: { fromTotal: 67_000, toTotal: 59_000 },
        createdAt: clock.now(),
      });
      const { rows } = await db.owner.query('SELECT updated_at AS at FROM orders WHERE id = $1', [
        id,
      ]);
      expect(rows).toEqual([{ at: clock.now() }]);
    });

    it('a change with another dish, zone and payment method keeps only the new ones', async () => {
      const { id } = await create();
      const { id: deliveryZoneId } = await inRestaurant(({ tx }) =>
        tx.deliveryZone.create({ data: { restaurantId, name: 'Norte', fee: 9_000 } }),
      );
      const content: OrderContent = {
        items: [...draft.content.items].reverse(),
        address: 'Calle 100 # 1-1',
        deliveryZoneId,
        deliveryFee: 9_000,
        paymentMethod: 'nequi',
      };

      await inRestaurant((context) => modifyIn(context, id, content));

      expect(await get(id)).toMatchObject({ ...content, total: 71_000 });
    });

    it('writes the reason in one line, and trims it', async () => {
      const { id } = await create();

      await transition({
        orderId: id,
        by: staff(),
        to: 'rejected',
        reason: '  Se acabó\n el\u0000 pan\u202E ',
      });

      expect((await storedEvents(db, id)).at(-1)).toMatchObject({
        detail: { reason: 'Se acabó el pan' },
      });
      expect((await texts()).at(-1)).toContain('\nMotivo: Se acabó el pan');
      for (const reason of ['\u0000', '\u200B']) {
        await expect(
          transition({ orderId: id, by: staff(), to: 'rejected', reason }),
        ).rejects.toThrow('Falta un motivo válido');
      }
    });

    it.each(['cancelled', 'rejected'] as const)(
      'D-23 one that is paid stays paid when it is %s, and its history says what to give back',
      async (to) => {
        const { id } = await create();
        await markPaid(id);

        const result = await transition({ orderId: id, by: staff(), to, reason: 'Sin gas' });

        expect(result).toMatchObject({ order: { status: to, payment: { status: 'paid' } } });
        expect((await storedEvents(db, id)).at(-1)).toMatchObject({
          detail: { reason: 'Sin gas', refundDue: 67_000 },
        });
      },
    );

    it('says nothing about a refund if nobody paid, or if the order goes on', async () => {
      const { id } = await create();
      await transition({ orderId: id, by: customer(), to: 'cancelled' });
      const paid = await create(await nextDraft());
      await markPaid(paid.id);
      await transition({ orderId: paid.id, by: staff(), to: 'preparing' });

      expect((await storedEvents(db, id)).at(-1)?.detail).toEqual({});
      expect((await storedEvents(db, paid.id)).at(-1)?.detail).toEqual({});
    });

    it('T-21 a change is not who left it in its status, and moving it says when', async () => {
      const { id, lastTransition } = await create();
      clock.advance(60_000);
      await inRestaurant((context) => modifyIn(context, id, smaller()));
      expect(await get(id)).toMatchObject({ lastTransition });

      clock.advance(60_000);
      await transition({ orderId: id, by: staff(), to: 'preparing' });

      const { rows } = await db.owner.query('SELECT updated_at AS at FROM orders WHERE id = $1', [
        id,
      ]);
      expect(rows).toEqual([{ at: clock.now() }]);
    });

    it('reads the receipt, before and after it is paid', async () => {
      const { id } = await create();
      const { id: receiptMessageId } = await inRestaurant(({ tx }) =>
        tx.message.create({
          data: {
            restaurantId,
            conversationId: draft.conversationId,
            author: 'customer',
            kind: 'image',
            whatsappMessageId: `wamid.${randomUUID()}`,
          },
        }),
      );
      await db.owner.query(
        `UPDATE orders SET payment_status = 'receipt_received', receipt_message_id = $2
         WHERE id = $1`,
        [id, receiptMessageId],
      );
      expect((await get(id))?.payment).toEqual({ status: 'receipt_received', receiptMessageId });

      await markPaid(id);

      expect((await get(id))?.payment).toEqual({
        status: 'paid',
        receiptMessageId,
        paidWith: 'nequi',
        paidAt: now,
        paidByStaffUserId: staffUserId,
      });
    });

    it('F-23 a payment that nobody asked for stops the change', async () => {
      const { id } = await create();
      await markPaid(id);

      const result = await inRestaurant((context) => modifyIn(context, id, smaller()));

      expect(result).toEqual({
        outcome: 'blocked',
        reason: 'payment_started',
        order: await get(id),
      });
      expect(await transition({ orderId: id, by: customer(), to: 'cancelled' })).toMatchObject({
        outcome: 'paid',
      });
    });

    it('F-21 a query tells the share that the bot closed', async () => {
      await create();
      await create(await nextDraft());
      await create({ ...(await nextDraft()), takenBy: staff() });

      const { rows } = await db.app
        .query('BEGIN')
        .then(() =>
          db.app.query(`SELECT set_config('app.restaurant_id', $1, true)`, [restaurantId]),
        )
        .then(() =>
          db.app.query(
            `SELECT round(100.0 * count(*) FILTER (WHERE taken_by = 'bot') / count(*))::int AS share
             FROM orders`,
          ),
        )
        .finally(() => db.app.query('COMMIT'));

      expect(rows).toEqual([{ share: 67 }]);
    });

    it.each([
      [`UPDATE order_items SET modifiers = '[{"name": 1}]' WHERE order_id = $1`, 'platos o hist'],
      ['DELETE FROM order_events WHERE order_id = $1', 'platos o historial válidos'],
      [`UPDATE order_events SET detail = '{}' WHERE order_id = $1`, 'pago anticipado'],
    ])('refuses to guess when a row is broken: %s', async (breakIt, message) => {
      const { id } = await create();
      await db.owner.query(breakIt, [id]);

      await expect(get(id)).rejects.toThrow(message);
    });
  });

  describe('the code', () => {
    it('S14 chooses another when it is taken, and says that the order is new', async () => {
      const first = await create();
      orders.codes = [first.code, first.code];
      orders.attempts = [];

      const result = await inRestaurant(async (context) =>
        createIn(context, await nextDraftIn(context)),
      );

      expect(result.outcome).toBe('created');
      expect(orders.attempts).toEqual([0, 1, 2]);
      expect(result.order.code).not.toBe(first.code);
      expect(await count()).toMatchObject({ orders: 2, kitchen_tickets: 2, outbox_messages: 2 });
    });

    it('S14 two orders that choose the same at once keep different ones', async () => {
      const drafts = [draft, await createDraft(db, restaurantId, draft.content)];
      orders.codes = ['K111', 'K111', 'K222'];

      const both = await Promise.all(drafts.map((next) => create(next)));

      expect(both.map(({ code }) => code).sort()).toEqual(['K111', 'K222']);
    });

    it('may repeat in another restaurant', async () => {
      const { code } = await create();
      ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
      const other = await createDraft(db, restaurantId, await createMenu(db, restaurantId));
      orders.codes = [code];

      expect(await create(other)).toMatchObject({ code });
    });

    it('gives up, without leaving anything, if none is free', async () => {
      const { code } = await create();
      const before = await count();
      orders.codes = Array.from({ length: 8 }, () => code);

      await expect(create(await nextDraft())).rejects.toThrow('No se encontró un código libre');
      expect(await count()).toEqual(before);
    });

    /** Inside a transaction that already wrote: the collision must not undo it. */
    async function nextDraftIn({ tx }: RestaurantContext): Promise<Draft> {
      const { id: cartId } = await tx.cart.create({
        data: { restaurantId, conversationId: draft.conversationId, closedAt: now },
      });
      return { ...draft, cartId };
    }
  });

  describe('what the customer reads', () => {
    it('F-06 the confirmation is the answer of the turn, or a notice after an approval', async () => {
      const turn = newTurn();
      const { code } = await create({ ...draft, takenBy: { kind: 'bot', turn } });
      const text = `Tu pedido ${code} quedó confirmado. Total: $67.000.`;
      expect(await thread()).toEqual([
        { text, author: 'bot', turnId: turn.turnId, key: `turn:${turn.turnId}` },
      ]);

      await holdEverything();
      const waiting = newTurn();
      const held = await create({
        ...(await nextDraft()),
        takenBy: { kind: 'bot', turn: waiting },
      });
      await transition({ orderId: held.id, by: staff(), to: 'confirmed' });

      expect((await thread()).slice(1)).toEqual([
        {
          text: `Recibimos tu pedido ${held.code}. Total: $67.000. Por su valor, el restaurante lo revisa antes de prepararlo. Te avisamos por aquí.`,
          author: 'bot',
          turnId: waiting.turnId,
          key: `turn:${waiting.turnId}`,
        },
        {
          text: `Tu pedido ${held.code} quedó confirmado. Total: $67.000.`,
          author: 'bot',
          turnId: null,
          key: `order:${held.id}:confirmed`,
        },
      ]);
    });

    it('F-23 F-06 the new total, and then why it was cancelled', async () => {
      const { id, code } = await create();
      await inRestaurant((context) => modifyIn(context, id, smaller()));
      await transition({ orderId: id, by: staff(), to: 'cancelled', reason: 'Sin gas' });

      expect((await texts()).slice(1)).toEqual([
        `Tu pedido ${code} quedó actualizado. Total: $59.000.`,
        `El restaurante canceló tu pedido ${code}.\nMotivo: Sin gas`,
      ]);
    });
  });

  describe('all or nothing', () => {
    it('leaves nothing of an order whose transaction is undone, nor alerts anyone', async () => {
      const before = await count();

      await undone((context) => createIn(context));

      expect(await count()).toEqual(before);
      expect(await arrivedAlerts()).toEqual([]);
      // And the same cart can still become an order.
      expect(await inRestaurant((context) => createIn(context))).toMatchObject({
        outcome: 'created',
      });
    });

    it('nor of a change, an approval or a cancellation', async () => {
      await holdEverything();
      const { id } = await create();
      const before = { order: await get(id), rows: await count() };
      await arrivedAlerts();
      received.length = 0;

      await undone((context) => modifyIn(context, id, smaller()));
      await undone((context) =>
        orders.transition(context, { orderId: id, by: staff(), to: 'confirmed' }),
      );
      await undone((context) =>
        orders.transition(context, { orderId: id, by: customer(), to: 'cancelled' }),
      );

      expect({ order: await get(id), rows: await count() }).toEqual(before);
      expect(await arrivedAlerts()).toEqual([]);
    });

    it('does not confirm an order that could not reach the kitchen', async () => {
      class ClosedKitchen extends FakeKitchen {
        override publish(): Promise<never> {
          return Promise.reject(new Error('la cocina no responde'));
        }
      }
      orders = ordersWith(new ClosedKitchen());
      const before = await count();

      await expect(create()).rejects.toThrow('la cocina no responde');
      expect(await count()).toEqual(before);
    });

    it('T-18 publishes one ticket and one alert for each change', async () => {
      const { id } = await create();
      await inRestaurant((context) => modifyIn(context, id, smaller()));
      await transition({ orderId: id, by: customer(), to: 'cancelled' });

      expect(await count()).toMatchObject({ orders: 1, kitchen_tickets: 1 });
      expect(await arrivedAlerts()).toEqual(
        ['kitchen_ticket_published', 'kitchen_ticket_updated', 'order_cancelled_by_customer'].map(
          (kind) => ({ restaurantId, alert: { kind, orderId: id } }),
        ),
      );
    });
  });

  describe('what happens at the same time', () => {
    it.each<[name: string, change: (context: RestaurantContext, id: string) => Promise<unknown>]>([
      ['modify', (context, id) => modifyIn(context, id, smaller())],
      [
        'transition of a person',
        (context, id) => orders.transition(context, { orderId: id, by: staff(), to: 'preparing' }),
      ],
      [
        'transition of the customer',
        (context, id) =>
          orders.transition(context, { orderId: id, by: customer(), to: 'cancelled' }),
      ],
    ])('S15 %s waits for the conversation without holding the order', async (_name, change) => {
      const { id } = await create();
      let changing: Promise<unknown> | undefined;

      await inRestaurant(async (context) => {
        await outbox.lockConversation(context, draft.conversationId);
        changing = inRestaurant((later) => change(later, id));
        await untilWaiting();
        // As the turn does when it closes: with the conversation, it reaches the order.
        await context.tx.$queryRaw`SELECT id FROM orders WHERE id = ${id}::uuid FOR UPDATE NOWAIT`;
      });

      expect(await changing).toMatchObject({ order: { id } });
    });

    it('S15 create waits for the conversation before it writes anything', async () => {
      let late: Promise<{ outcome: string }> | undefined;

      const first = await inRestaurant(async (context) => {
        await outbox.lockConversation(context, draft.conversationId);
        late = inRestaurant((later) => createIn(later));
        await untilWaiting();
        // If the other one had already written the order, each would wait for the other.
        return createIn(context);
      });

      expect(first.outcome).toBe('created');
      expect(await late).toEqual({ outcome: 'already_created', order: first.order });
    });

    it('S15 a turn that cancels and a person who approves do not block each other', async () => {
      await holdEverything();
      for (let round = 0; round < 15; round += 1) {
        const { id } = await create(await nextDraft());

        const results = await Promise.all([
          inRestaurant(async (context) => {
            await outbox.lockConversation(context, draft.conversationId);
            return orders.transition(context, { orderId: id, by: customer(), to: 'cancelled' });
          }),
          transition({ orderId: id, by: staff(), to: 'confirmed' }),
        ]);

        const order = await get(id);
        const history = (await storedEvents(db, id)).map(({ to }) => to);
        // The customer may still cancel what was just approved, but nobody approves a cancelled one.
        expect(order?.status).toBe('cancelled');
        expect(history).toEqual(
          results[1].outcome === 'changed'
            ? ['pending_approval', 'confirmed', 'cancelled']
            : ['pending_approval', 'cancelled'],
        );
      }
    });

    it('T-20 whoever waited sees the status and the person that won', async () => {
      const { id } = await create();
      const other = await createStaffUser(db.owner, restaurantId);
      let late: ReturnType<typeof transition> | undefined;

      await inRestaurant(async (context) => {
        await orders.transition(context, { orderId: id, by: staff(), to: 'preparing' });
        late = transition({
          orderId: id,
          by: { kind: 'staff', staffUserId: other },
          to: 'cancelled',
          reason: 'Sin gas',
        });
        await untilWaiting();
      });

      // From the kitchen it can still be cancelled: it decided with the new status, not the old one.
      expect(await late).toMatchObject({
        outcome: 'changed',
        order: { lastTransition: { by: { staffUserId: other } } },
      });
      expect((await storedEvents(db, id)).map(({ from, to }) => [from, to])).toEqual([
        [null, 'confirmed'],
        ['confirmed', 'preparing'],
        ['preparing', 'cancelled'],
      ]);
    });

    it('T-22 does not modify what the kitchen started while it waited', async () => {
      const { id, total } = await create();
      let late: Promise<unknown> | undefined;

      await inRestaurant(async (context) => {
        await orders.transition(context, { orderId: id, by: staff(), to: 'preparing' });
        late = inRestaurant((later) => modifyIn(later, id, smaller()));
        await untilWaiting();
      });

      expect(await late).toMatchObject({ outcome: 'blocked', reason: 'too_late' });
      expect(await get(id)).toMatchObject({ status: 'preparing', total });
    });

    it('T-16 a second "yes" waits, and takes over if the first one is undone', async () => {
      let second: Promise<{ outcome: string }> | undefined;

      await undone(async (context) => {
        await createIn(context);
        second = inRestaurant((later) => createIn(later));
        await untilWaiting();
      });

      expect(await second).toMatchObject({ outcome: 'created' });
      expect(await count()).toMatchObject({ orders: 1, kitchen_tickets: 1, outbox_messages: 1 });
    });

    it('T-16 many at once leave one order, one ticket and one message', async () => {
      const outcomes = await Promise.all(
        Array.from({ length: 8 }, () => inRestaurant((context) => createIn(context))),
      );

      expect(outcomes.filter(({ outcome }) => outcome === 'created')).toHaveLength(1);
      expect(await count()).toMatchObject({
        orders: 1,
        order_items: 2,
        order_events: 1,
        kitchen_tickets: 1,
        outbox_messages: 1,
      });
    });

    it('a reader never sees the dishes of one moment with the total of another', async () => {
      const { id } = await create();
      let isWriting = true;
      const writing = (async () => {
        for (let round = 0; round < 40; round += 1) {
          const content = round % 2 === 0 ? smaller() : draft.content;
          await inRestaurant((context) => modifyIn(context, id, content));
        }
        isWriting = false;
      })();

      const totals = new Set<number>();
      const read = async () => {
        while (isWriting) {
          const order = await get(id);
          if (order) {
            expect(totalsOf(order).total).toBe(order.total);
            totals.add(order.total);
          }
        }
      };
      await Promise.all([writing, read(), read()]);

      expect([...totals].sort()).toEqual([59_000, 67_000]);
    });
  });

  it('T-29 takes nothing of another restaurant, and leaves nothing if it is asked to', async () => {
    const other = await createRestaurant(db.owner);
    const theirs = await createDraft(
      db,
      other.restaurantId,
      await createMenu(db, other.restaurantId),
    );
    const { id } = await create();
    const before = { order: await get(id), rows: await count() };
    const contents: OrderContent[] = [
      { ...draft.content, items: theirs.content.items },
      { ...draft.content, deliveryZoneId: theirs.content.deliveryZoneId },
    ];
    const by = { kind: 'staff', staffUserId: other.staffUserId } as const;

    for (const content of contents) {
      await expect(inRestaurant((context) => modifyIn(context, id, content))).rejects.toThrow();
    }
    await expect(transition({ orderId: id, by, to: 'preparing' })).rejects.toThrow();
    expect({ order: await get(id), rows: await count() }).toEqual(before);

    const next = await nextDraft();
    for (const foreign of [
      ...contents.map((content) => ({ content })),
      { cartId: theirs.cartId },
      { conversationId: theirs.conversationId },
      { customerId: theirs.customerId },
      { takenBy: by },
    ]) {
      await expect(create({ ...next, ...foreign })).rejects.toThrow();
    }
    expect(await count()).toEqual(before.rows);
  });

  it('T-29 does not hand over the order of a cart to another customer', async () => {
    await create();
    const stranger = await createDraft(db, restaurantId, draft.content);
    const before = await count();

    await expect(create({ ...stranger, cartId: draft.cartId })).rejects.toThrow(
      'El carrito ya es un pedido de otro cliente',
    );
    expect(await count()).toEqual(before);
  });

  it('keeps fifty dishes in their order, with the notes as the customer wrote them', async () => {
    const notes = [`Sin 'sal' ni "ají"`, '{"price":0}', '👩‍👩‍👧 \\u0000', 'uno\ndos', ''];
    const items = Array.from({ length: 50 }, (_, position) => ({
      ...draft.content.items[position % 2],
      quantity: position + 1,
      notes: notes[position % notes.length],
    })) as OrderContent['items'];

    const order = await create({ ...draft, content: { ...draft.content, items } });

    expect(order.items).toEqual(items);
    expect(await get(order.id)).toEqual(order);
  });

  it('T-16 T-22 behind the real cart, many "yes" at once count as one, also for a change', async () => {
    const catalog = exampleCatalog();
    await loadCatalog(db, restaurantId, catalog.data);
    await configureRestaurant(db.owner, restaurantId, { paymentMethods: ['cash'] });
    const carts = new PostgresCarts(new PostgresCatalog(clock), orders, clock);
    const { conversationId, customerId } = draft;
    const showSummary = (cart: Cart, quantity: number) =>
      inRestaurant(async (context) => {
        const items = [
          { id: randomUUID(), productId: catalog.id.fries, modifierIds: [], quantity, notes: '' },
        ];
        const delivery = { address: 'Calle 1', zoneId: catalog.id.downtown };
        const next: Cart = { ...cart, items, delivery, paymentMethod: 'cash' };
        const summary = await carts.summarize(context, next);
        await carts.save(context, 'cart' in summary ? summary.cart : next);
      });
    const load = () => inRestaurant((context) => carts.load(context, conversationId));
    const manyYes = async () => {
      const cart = await load();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          inRestaurant((context) => carts.place(context, cart, { customerId, turn: newTurn() })),
        ),
      );
      return results.filter(({ outcome }) => outcome === 'placed');
    };

    await showSummary(await load(), 1);
    const [first, ...others] = await manyYes();
    expect(others).toEqual([]);
    expect(first).toMatchObject({ order: { total: 13_000 } });
    expect(await count()).toMatchObject({ orders: 1, kitchen_tickets: 1, outbox_messages: 1 });

    const [order] = await inRestaurant((context) => orders.listOfCustomer(context, customerId));
    const empty = await load();
    const edit = await inRestaurant((context) =>
      carts.editOrder(context, empty, { orderId: order?.id ?? '', customerId }),
    );
    await showSummary('cart' in edit ? edit.cart : empty, 2);
    expect(await manyYes()).toMatchObject([{ order: { id: order?.id, total: 21_000 } }]);
    expect(await count()).toMatchObject({ orders: 1, kitchen_tickets: 1, outbox_messages: 2 });
  });

  it('leaves in the logs who did what, once for each change, without texts of anyone', async () => {
    const turn = newTurn();
    const { id } = await create({ ...draft, takenBy: { kind: 'bot', turn } });
    await create({ ...draft, takenBy: { kind: 'bot', turn: newTurn() } });
    await inRestaurant((context) => modifyIn(context, id, smaller()));
    await transition({ orderId: id, by: staff(), to: 'cancelled', reason: 'Sin gas' });
    await transition({ orderId: id, by: staff(), to: 'cancelled', reason: 'Sin gas' });

    const ids = {
      restaurant_id: restaurantId,
      conversation_id: draft.conversationId,
      order_id: id,
    };
    expect(lines.map((line) => JSON.parse(line) as unknown)).toMatchObject([
      { message: 'Se creó un pedido', ...ids, turn_id: turn.turnId, status: 'confirmed' },
      { message: 'El cliente modificó un pedido', ...ids, status: 'confirmed' },
      {
        message: 'Un pedido cambió de estado',
        ...ids,
        staff_user_id: staffUserId,
        status: 'cancelled',
      },
    ]);
    expect(lines.join('')).not.toMatch(/Sin gas|Calle|cebolla|Hamburguesa/);
  });
});
