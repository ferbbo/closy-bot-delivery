import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import type { Kitchen } from '../../../src/modules/kitchen/kitchen.js';
import { PanelDestination } from '../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../src/modules/kitchen/postgres-kitchen.js';
import type { OrderContent, TransitionRequest } from '../../../src/modules/orders/orders.js';
import { OrdersModule } from '../../../src/modules/orders/orders.module.js';
import { Payments } from '../../../src/modules/orders/payments.js';
import { PostgresOrders } from '../../../src/modules/orders/postgres-orders.js';
import { PostgresPayments } from '../../../src/modules/orders/postgres-payments.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { PANEL_ALERTS_CHANNEL, PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../src/platform/alerts/postgres-panel-alerts.js';
import { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import type { PaymentMethod } from '../../../src/platform/database/generated/enums.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { FakeBucket } from '../../../src/platform/storage/fake-bucket.js';
import { type Draft, newTurn } from '../../support/contracts/orders-harness.js';
import { describePaymentsContract } from '../../support/contracts/payments-contract.js';
import {
  createDraft,
  createMenu,
  loggerTo,
  postgresOrdersHarness,
  storedEvents,
} from '../orders/order-fixtures.js';
import { configureRestaurant, createRestaurant, createStaffUser } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

interface NewImage {
  author?: 'customer' | 'bot';
  kind?: 'image' | 'text';
  mediaKey?: string | null;
}

/** A message of the thread. By default, an image of the customer that is already in the bucket. */
async function createMessage(
  db: TestDatabase,
  restaurantId: string,
  conversationId: string,
  { author = 'customer', kind = 'image', mediaKey }: NewImage = {},
): Promise<string> {
  const id = randomUUID();
  await db.database.withRestaurant(restaurantId, ({ tx }) =>
    tx.message.create({
      data: {
        id,
        restaurantId,
        conversationId,
        author,
        kind,
        whatsappMessageId: `wamid.${id}`,
        mediaKey: mediaKey === undefined ? `restaurantes/${restaurantId}/${id}.jpg` : mediaKey,
      },
    }),
  );
  return id;
}

describePaymentsContract('PostgresPayments', async () => {
  const { db, ...harness } = await postgresOrdersHarness();
  const { orders, outbox, alerts, clock } = harness;
  return {
    ...harness,
    payments: new PostgresPayments(
      orders,
      outbox,
      alerts,
      clock,
      loggerTo([], clock),
      new FakeBucket(),
    ),
    createImage: (restaurantId, conversationId) => createMessage(db, restaurantId, conversationId),
  };
});

/** With the real orders, outbox, kitchen and alerts, which the contract does not use. */
describe('PostgresPayments', () => {
  const now = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(now);
  const alerts = new PostgresPanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const realKitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const lines: string[] = [];
  const received: unknown[] = [];
  let orders: PostgresOrders;
  let payments: PostgresPayments;
  let db: TestDatabase;
  let restaurantId: string;
  let staffUserId: string;
  let draft: Draft;

  const cookWith = (kitchen: Kitchen) => {
    const logger = loggerTo(lines, clock);
    orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
    payments = new PostgresPayments(orders, outbox, alerts, clock, logger, new FakeBucket());
  };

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
    cookWith(realKitchen);
    ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
    draft = await createDraft(db, restaurantId, await createMenu(db, restaurantId));
    lines.length = 0;
    received.length = 0;
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const staff = () => ({ kind: 'staff', staffUserId }) as const;
  const nextDraft = () => createDraft(db, restaurantId, draft.content, draft);
  const create = async (from: Draft = draft, paymentMethod: PaymentMethod = 'cash') => {
    clock.advance(1_000);
    const content: OrderContent = { ...from.content, paymentMethod };
    const { order } = await inRestaurant((context) =>
      orders.create(context, { ...from, content, takenBy: { kind: 'bot', turn: newTurn() } }),
    );
    return order;
  };
  const get = (orderId: string) => inRestaurant((context) => orders.get(context, orderId));
  const paymentOf = async (orderId: string) => (await get(orderId))?.payment;
  const move = async (orderId: string, ...path: ('confirmed' | 'preparing' | 'on_the_way')[]) => {
    for (const to of path) {
      await inRestaurant((context) => orders.transition(context, { orderId, by: staff(), to }));
    }
  };
  const deliver = async (orderId: string) => {
    await move(orderId, 'preparing', 'on_the_way');
    await inRestaurant((context) =>
      orders.transition(context, { orderId, by: staff(), to: 'delivered' }),
    );
  };
  const stop = (orderId: string, to: 'cancelled' | 'rejected') =>
    inRestaurant((context) =>
      orders.transition(context, { orderId, by: staff(), to, reason: 'Sin gas' }),
    );

  const image = (message?: NewImage, conversationId = draft.conversationId) =>
    createMessage(db, restaurantId, conversationId, message);

  const registerIn = (context: RestaurantContext, messageId: string) =>
    payments.registerReceipt(context, { customerId: draft.customerId, messageId });
  const register = (messageId: string) => inRestaurant((context) => registerIn(context, messageId));
  const assignIn = (context: RestaurantContext, orderId: string, messageId: string) =>
    payments.assignReceipt(context, { orderId, messageId, staffUserId });
  const assign = (orderId: string, messageId: string) =>
    inRestaurant((context) => assignIn(context, orderId, messageId));
  const markPaidIn = (context: RestaurantContext, orderId: string, by = staffUserId) =>
    payments.markPaid(context, { orderId, paidWith: 'nequi', staffUserId: by });
  const markPaid = (orderId: string, by = staffUserId) =>
    inRestaurant((context) => markPaidIn(context, orderId, by));
  const receiptUrl = (orderId: string) =>
    inRestaurant((context) => payments.receiptUrl(context, orderId));

  /** Closes the conversation of the draft and opens the one the customer writes in next. */
  const nextConversation = () =>
    inRestaurant(async ({ tx }) => {
      const { customerId, conversationId: id } = draft;
      await tx.conversation.update({
        where: { restaurantId_id: { restaurantId, id } },
        data: { closedAt: now },
      });
      const next = await tx.conversation.create({ data: { restaurantId, customerId } });
      return next.id;
    });

  /** Every row that a payment may leave, of this restaurant. */
  const stored = async () => {
    const { rows } = await db.owner.query<Record<string, unknown>>(
      `SELECT
         (SELECT count(*)::int FROM order_events WHERE restaurant_id = $1) AS events,
         (SELECT count(*)::int FROM kitchen_tickets WHERE restaurant_id = $1) AS tickets,
         (SELECT count(*)::int FROM outbox_messages WHERE restaurant_id = $1) AS notices,
         (SELECT json_agg(o ORDER BY o.created_at, o.id) FROM orders o WHERE restaurant_id = $1)
           AS orders,
         (SELECT json_agg(m ORDER BY m.sequence) FROM messages m
          WHERE restaurant_id = $1 AND author = 'customer') AS received`,
      [restaurantId],
    );
    return rows[0];
  };
  const lastEvent = async (orderId: string) => (await storedEvents(db, orderId)).at(-1);
  const paymentEvents = async (orderId: string) =>
    (await storedEvents(db, orderId)).filter(({ kind }) => kind === 'payment');

  const texts = async () => {
    const { rows } = await db.owner.query<{ text: string }>(
      'SELECT text FROM outbox_messages WHERE conversation_id = $1 ORDER BY sequence',
      [draft.conversationId],
    );
    return rows.map(({ text }) => text);
  };

  /** Postgres delivers what is waiting before it answers a query of the listening connection. */
  const arrivedAlerts = async () => {
    await db.app.query('SELECT 1');
    return received.splice(0);
  };
  const alertOf = (kind: string, orderId: string) => ({ restaurantId, alert: { kind, orderId } });

  const undone = async (work: (context: RestaurantContext) => Promise<unknown>) => {
    await expect(
      inRestaurant(async (context) => {
        await work(context);
        throw new Error('se deshace');
      }),
    ).rejects.toThrow('se deshace');
  };

  async function untilWaiting(): Promise<void> {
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

  describe('what the processes receive', () => {
    const provided = new Map<unknown, unknown>([
      [Clock, clock],
      [PanelAlerts, alerts],
      [AppLogger, loggerTo([], clock)],
    ]);
    const provide = async () =>
      (
        await Test.createTestingModule({ imports: [OrdersModule] })
          .useMocker((token) => provided.get(token))
          .compile()
      ).get(Payments);

    it('is this implementation', async () => {
      expect(await provide()).toBeInstanceOf(PostgresPayments);
    });

    it('fails instead of hiding a stored receipt while there is no bucket', async () => {
      const { id } = await create();
      await register(await image());
      const withoutBucket = await provide();

      await expect(
        inRestaurant((context) => withoutBucket.receiptUrl(context, id)),
      ).rejects.toThrow('bucket');
    });
  });

  describe('what is stored', () => {
    it('S1 the receipt, and which image it was in the history', async () => {
      const { id } = await create();
      const messageId = await image();
      clock.advance(60_000);

      await register(messageId);

      const { rows } = await db.owner.query(
        `SELECT payment_status, receipt_message_id, paid_with, paid_at, paid_by_staff_user_id,
           status, updated_at FROM orders WHERE id = $1`,
        [id],
      );
      expect(rows).toEqual([
        {
          payment_status: 'receipt_received',
          receipt_message_id: messageId,
          paid_with: null,
          paid_at: null,
          paid_by_staff_user_id: null,
          status: 'confirmed',
          updated_at: clock.now(),
        },
      ]);
      expect(await lastEvent(id)).toEqual({
        kind: 'payment',
        from: null,
        to: null,
        fromPayment: 'pending',
        toPayment: 'receipt_received',
        actor: 'customer',
        staffUserId: null,
        detail: { receiptMessageId: messageId },
        createdAt: clock.now(),
      });
    });

    it('T-39 who marked it paid, when and with what, also in the history', async () => {
      const { id } = await create();
      clock.advance(60_000);

      await markPaid(id);

      const { rows } = await db.owner.query(
        `SELECT payment_status, paid_with, paid_at, paid_by_staff_user_id, payment_method,
           updated_at FROM orders WHERE id = $1`,
        [id],
      );
      expect(rows).toEqual([
        {
          payment_status: 'paid',
          paid_with: 'nequi',
          paid_at: clock.now(),
          paid_by_staff_user_id: staffUserId,
          // How the customer planned to pay does not change.
          payment_method: 'cash',
          updated_at: clock.now(),
        },
      ]);
      expect(await lastEvent(id)).toMatchObject({
        fromPayment: 'pending',
        toPayment: 'paid',
        actor: 'staff',
        staffUserId,
        detail: { paidWith: 'nequi' },
        createdAt: clock.now(),
      });
    });

    it('F-25 the order that loses its receipt says which one, and keeps none', async () => {
      const chosen = await create();
      const newest = await create(await nextDraft());
      const messageId = await image();
      await register(messageId);

      await assign(chosen.id, messageId);

      const { rows } = await db.owner.query(
        'SELECT receipt_message_id AS receipt FROM orders WHERE id = $1',
        [newest.id],
      );
      expect(rows).toEqual([{ receipt: null }]);
      expect((await lastEvent(newest.id))?.detail).toEqual({ receiptMessageId: messageId });
      expect((await lastEvent(chosen.id))?.detail).toEqual({ receiptMessageId: messageId });
    });

    it('the same receipt again changes nothing, nor alerts anyone', async () => {
      const { id } = await create();
      const messageId = await image();
      await register(messageId);
      const before = await stored();
      const order = await get(id);
      await arrivedAlerts();
      clock.advance(60_000);

      expect(await register(messageId)).toEqual({ outcome: 'attached', order });
      expect(await assign(id, messageId)).toEqual({ outcome: 'attached', order });

      expect(await stored()).toEqual(before);
      expect(await arrivedAlerts()).toEqual([]);
    });

    it.each(['cancelled', 'rejected'] as const)(
      'D-23 the money of one that was already %s goes back',
      async (to) => {
        const { id } = await create();
        await stop(id, to);

        expect(await markPaid(id)).toMatchObject({ outcome: 'paid', order: { status: to } });

        expect((await lastEvent(id))?.detail).toEqual({ paidWith: 'nequi', refundDue: 67_000 });
      },
    );
  });

  describe('which image and which order', () => {
    it('S9 refuses what is not an image of that customer', async () => {
      const order = await create();
      const other = await createDraft(db, restaurantId, draft.content);
      const wrong = [
        await image({ kind: 'text', mediaKey: null }),
        await image({ author: 'bot' }),
        await image({}, other.conversationId),
        randomUUID(),
      ];

      for (const messageId of wrong) {
        await expect(register(messageId)).rejects.toThrow('no es una imagen de ese cliente');
        expect(await assign(order.id, messageId)).toEqual({ outcome: 'not_found' });
      }
      expect(await get(order.id)).toEqual(order);
    });

    it('T-24 takes one that arrives in a later conversation', async () => {
      const older = await create();
      const newest = await create(await nextDraft());
      await deliver(newest.id);
      const messageId = await image({}, await nextConversation());

      expect(await register(messageId)).toMatchObject({ order: { id: newest.id } });
      expect(await assign(older.id, messageId)).toMatchObject({ order: { id: older.id } });

      expect(await paymentOf(newest.id)).toEqual({ status: 'pending' });
    });

    it('does not give an order of another restaurant a receipt, nor takes theirs', async () => {
      const { id } = await create();
      const mine = await image();
      const other = await createRestaurant(db.owner);
      const theirs = await createDraft(
        db,
        other.restaurantId,
        await createMenu(db, other.restaurantId),
      );
      const theirImage = await createMessage(db, other.restaurantId, theirs.conversationId);
      const inTheirs = <T>(work: (context: RestaurantContext) => Promise<T>) =>
        db.database.withRestaurant(other.restaurantId, work);

      expect(await assign(id, theirImage)).toEqual({ outcome: 'not_found' });
      expect(await inTheirs((context) => assignIn(context, id, mine))).toEqual({
        outcome: 'not_found',
      });
      await expect(inTheirs((context) => registerIn(context, mine))).rejects.toThrow(
        'no es una imagen',
      );
      expect(await paymentOf(id)).toEqual({ status: 'pending' });
    });

    it('does not say that a person of another restaurant received the money', async () => {
      const { id } = await create();
      const other = await createRestaurant(db.owner);
      const before = await stored();

      await expect(markPaid(id, other.staffUserId)).rejects.toThrow();
      expect(await stored()).toEqual(before);
    });
  });

  describe('all or nothing', () => {
    it('leaves nothing if the transaction is undone, nor alerts anyone', async () => {
      await configureRestaurant(db.owner, restaurantId, { prepayment: 'transfer_only' });
      const older = await create();
      const held = await create(await nextDraft(), 'transfer');
      const messageId = await image();
      await register(messageId);
      const before = await stored();
      await arrivedAlerts();

      await undone(async (context) => registerIn(context, await image()));
      await undone((context) => assignIn(context, older.id, messageId));
      await undone((context) => markPaidIn(context, held.id));

      expect({ ...(await stored()), received: null }).toEqual({ ...before, received: null });
      expect(await arrivedAlerts()).toEqual([]);
    });

    it('T-41 is not paid if it could not reach the kitchen', async () => {
      class ClosedKitchen extends FakeKitchen {
        override publish(): Promise<never> {
          return Promise.reject(new Error('la cocina no responde'));
        }
      }
      await configureRestaurant(db.owner, restaurantId, { prepayment: 'transfer_only' });
      const { id } = await create(draft, 'transfer');
      const before = await stored();
      cookWith(new ClosedKitchen());

      await expect(markPaid(id)).rejects.toThrow('la cocina no responde');
      expect(await stored()).toEqual(before);
    });

    it('S12 gives a single alert for each change', async () => {
      await configureRestaurant(db.owner, restaurantId, { prepayment: 'transfer_only' });
      const cash = await create();
      const held = await create(await nextDraft(), 'transfer');
      const messageId = await image();
      await arrivedAlerts();

      await register(messageId);
      expect(await arrivedAlerts()).toEqual([alertOf('payment_receipt_received', held.id)]);
      await assign(cash.id, messageId);
      expect(await arrivedAlerts()).toEqual([
        alertOf('order_changed', held.id),
        alertOf('order_changed', cash.id),
      ]);
      await markPaid(cash.id);
      expect(await arrivedAlerts()).toEqual([alertOf('order_changed', cash.id)]);
      await markPaid(held.id);
      expect(await arrivedAlerts()).toEqual([alertOf('kitchen_ticket_published', held.id)]);
      await markPaid(held.id);
      expect(await arrivedAlerts()).toEqual([]);
    });
  });

  describe('what happens at the same time', () => {
    it.each<
      [
        name: string,
        change: (context: RestaurantContext, id: string, messageId: string) => Promise<unknown>,
      ]
    >([
      ['registerReceipt', (context, _id, messageId) => registerIn(context, messageId)],
      ['assignReceipt', (context, id, messageId) => assignIn(context, id, messageId)],
      ['markPaid', (context, id) => markPaidIn(context, id)],
    ])('S11 %s waits for the conversation without holding the order', async (_name, change) => {
      const { id } = await create();
      const messageId = await image();
      let changing: Promise<unknown> | undefined;

      await inRestaurant(async (context) => {
        await outbox.lockConversation(context, draft.conversationId);
        changing = inRestaurant((later) => change(later, id, messageId));
        await untilWaiting();
        // As the turn does when it closes: with the conversation, it reaches the order.
        await context.tx.$queryRaw`SELECT id FROM orders WHERE id = ${id}::uuid FOR UPDATE NOWAIT`;
      });

      expect(await changing).toMatchObject({ order: { id } });
    });

    it('T-39 T-41 many at once leave one payment, one ticket and one message', async () => {
      await configureRestaurant(db.owner, restaurantId, { prepayment: 'transfer_only' });
      const { id } = await create(draft, 'transfer');
      const people = await Promise.all(
        Array.from({ length: 8 }, () => createStaffUser(db.owner, restaurantId)),
      );

      const outcomes = await Promise.all(people.map((by) => markPaid(id, by)));

      const winner = people[outcomes.findIndex(({ outcome }) => outcome === 'paid')];
      expect(outcomes.filter(({ outcome }) => outcome === 'paid')).toHaveLength(1);
      expect(await paymentEvents(id)).toMatchObject([{ staffUserId: winner }]);
      expect(await get(id)).toMatchObject({
        status: 'confirmed',
        payment: { paidByStaffUserId: winner },
        lastTransition: { by: { kind: 'staff', staffUserId: winner } },
      });
      // The one that said that it was waiting, and the confirmation.
      expect(await stored()).toMatchObject({ tickets: 1, notices: 2 });
    });

    it('S10 a receipt that waited for a payment goes to the next unpaid order', async () => {
      const older = await create();
      const newest = await create(await nextDraft());
      const messageId = await image();
      let late: ReturnType<typeof register> | undefined;

      await inRestaurant(async (context) => {
        await markPaidIn(context, newest.id);
        late = register(messageId);
        await untilWaiting();
      });

      expect(await late).toMatchObject({ outcome: 'attached', order: { id: older.id } });
      expect(await paymentOf(newest.id)).toMatchObject({ status: 'paid', receiptMessageId: null });
    });

    it.each<[name: string, end: (context: RestaurantContext, id: string) => Promise<unknown>]>([
      ['paid', (context, id) => markPaidIn(context, id)],
      [
        'cancelled',
        (context, id) =>
          orders.transition(context, {
            orderId: id,
            by: staff(),
            to: 'cancelled',
            reason: 'Sin gas',
          }),
      ],
    ])('S10 also if it was %s from an older conversation than the image', async (_name, end) => {
      const older = await create();
      const newest = await create(await nextDraft());
      const messageId = await image({}, await nextConversation());
      let late: ReturnType<typeof register> | undefined;

      await inRestaurant(async (context) => {
        await end(context, newest.id);
        late = register(messageId);
        await untilWaiting();
      });

      expect(await late).toMatchObject({ outcome: 'attached', order: { id: older.id } });
      expect(await paymentEvents(newest.id)).not.toContainEqual(
        expect.objectContaining({ toPayment: 'receipt_received' }),
      );
    });

    it('S13 one of them waits for the other, even with orders of two conversations', async () => {
      const older = await create();
      const conversationId = await nextConversation();
      const newer = await create(
        await createDraft(db, restaurantId, draft.content, { ...draft, conversationId }),
      );
      const messageId = await image({}, conversationId);
      let late: ReturnType<typeof assign> | undefined;

      await inRestaurant(async (context) => {
        await assignIn(context, older.id, messageId);
        late = assign(newer.id, messageId);
        await untilWaiting();
      });

      expect(await late).toMatchObject({ outcome: 'attached', order: { id: newer.id } });
      expect(await paymentOf(older.id)).toEqual({ status: 'pending' });
    });

    it('S13 an order that is paid while its receipt is being moved keeps it', async () => {
      const older = await create();
      const conversationId = await nextConversation();
      const messageId = await image({}, conversationId);
      await register(messageId);
      const newer = await create(
        await createDraft(db, restaurantId, draft.content, { ...draft, conversationId }),
      );
      let late: ReturnType<typeof assign> | undefined;

      await inRestaurant(async (context) => {
        await markPaidIn(context, older.id);
        late = assign(newer.id, messageId);
        await untilWaiting();
      });

      expect(await late).toMatchObject({ outcome: 'attached', order: { id: newer.id } });
      expect(await paymentOf(older.id)).toMatchObject({
        status: 'paid',
        receiptMessageId: messageId,
      });
    });

    it('S13 a receipt that two people move at once ends in a single order', async () => {
      const first = await create();
      const second = await create(await nextDraft());
      const newest = await create(await nextDraft());
      for (let round = 0; round < 8; round += 1) {
        const messageId = await image();
        await register(messageId);

        await Promise.all([assign(first.id, messageId), assign(second.id, messageId)]);

        const holders = await Promise.all(
          [first, second, newest].map(async ({ id }) => {
            const payment = await paymentOf(id);
            return payment?.status === 'receipt_received' && payment.receiptMessageId === messageId;
          }),
        );
        expect(holders.filter(Boolean)).toHaveLength(1);
        expect(holders[2]).toBe(false);
      }
    });

    it.each([false, true])(
      'S13 a receipt that a person already gave to an order stays only there (paid: %s)',
      async (isPaid) => {
        const chosen = await create();
        const newest = await create(await nextDraft());
        const messageId = await image();
        await assign(chosen.id, messageId);
        if (isPaid) {
          await markPaid(chosen.id);
        }
        const before = await stored();

        // The turn that answers the image closes after the panel did.
        expect(await register(messageId)).toEqual({
          outcome: 'attached',
          order: await get(chosen.id),
        });

        expect(await stored()).toEqual(before);
        expect(await paymentOf(newest.id)).toEqual({ status: 'pending' });
      },
    );

    it('S11 crossing receipts between two conversations never blocks both', async () => {
      const older = await create();
      const oldImage = await image();
      const conversationId = await nextConversation();
      const newer = await create(
        await createDraft(db, restaurantId, draft.content, { ...draft, conversationId }),
      );
      const newImage = await image({}, conversationId);

      for (let round = 0; round < 10; round += 1) {
        await Promise.all([assign(older.id, newImage), assign(newer.id, oldImage)]);
        await Promise.all([assign(older.id, oldImage), assign(newer.id, newImage)]);
      }

      expect(await paymentOf(older.id)).toMatchObject({ receiptMessageId: oldImage });
      expect(await paymentOf(newer.id)).toMatchObject({ receiptMessageId: newImage });
    });

    it('T-23 paying and cancelling at once never leaves a payment without its refund', async () => {
      for (let round = 0; round < 10; round += 1) {
        const { id } = await create(await nextDraft());
        const by = { kind: 'customer', customerId: draft.customerId } as const;

        const [paid, cancelled] = await Promise.all([
          markPaid(id),
          inRestaurant((context) =>
            orders.transition(context, { orderId: id, by, to: 'cancelled' }),
          ),
        ]);

        const isCancelled = cancelled.outcome === 'changed';
        expect(paid.outcome).toBe('paid');
        expect(await get(id)).toMatchObject({
          status: isCancelled ? 'cancelled' : 'confirmed',
          payment: { status: 'paid' },
        });
        expect((await paymentEvents(id))[0]?.detail).toEqual({
          paidWith: 'nequi',
          ...(isCancelled && { refundDue: 67_000 }),
        });
      }
    });
  });

  describe('prepayment', () => {
    it('T-41 tells the customer that it waits, and then that it is confirmed', async () => {
      await configureRestaurant(db.owner, restaurantId, { prepayment: 'transfer_only' });
      const { id, code } = await create(draft, 'transfer');
      expect((await storedEvents(db, id))[0]?.detail).toEqual({ prepaymentDemanded: true });
      expect(await stored()).toMatchObject({ tickets: 0 });

      await markPaid(id);

      expect(await texts()).toEqual([
        `Recibimos tu pedido ${code}. Total: $67.000. El restaurante lo prepara cuando reciba el pago. Te avisamos por aquí.`,
        `Tu pedido ${code} quedó confirmado. Total: $67.000.`,
      ]);
      expect(await stored()).toMatchObject({ tickets: 1 });
    });

    it('T-41 the threshold itself is not a large order: paying approves it', async () => {
      await configureRestaurant(db.owner, restaurantId, {
        prepayment: 'transfer_only',
        approvalThreshold: 67_000,
      });
      const { id, hold } = await create(draft, 'nequi');
      expect(hold).toBe('prepayment');

      expect(await markPaid(id)).toMatchObject({ order: { status: 'confirmed', hold: null } });
    });

    it('D-79 a customer is new until one of their own orders is delivered', async () => {
      const known = await create();
      await configureRestaurant(db.owner, restaurantId, { prepayment: 'new_customers' });
      await move(known.id, 'preparing', 'on_the_way');
      expect(await create(await nextDraft())).toMatchObject({ hold: 'prepayment' });

      await inRestaurant((context) =>
        orders.transition(context, { orderId: known.id, by: staff(), to: 'delivered' }),
      );

      expect(await create(await nextDraft())).toMatchObject({ status: 'confirmed' });
      const other = await createDraft(db, restaurantId, draft.content);
      expect(await create(other)).toMatchObject({ hold: 'prepayment' });
    });
  });

  describe('reading', () => {
    it('T-40 lists every order that is owed, however many they are', async () => {
      const ids: string[] = [];
      for (let count = 0; count < 12; count += 1) {
        const { id } = await create(await nextDraft());
        ids.push(id);
      }
      await db.owner.query(`UPDATE orders SET status = 'delivered' WHERE restaurant_id = $1`, [
        restaurantId,
      ]);
      // With a receipt that nobody checked, it is still owed.
      await register(await image());

      const owed = await inRestaurant((context) => payments.listReceivables(context));

      expect(owed.map(({ id }) => id)).toEqual(ids);
      expect(owed.at(-1)).toEqual(await get(ids.at(-1) ?? ''));
    });

    it('S14 the link is to the file of the receipt, and expires in five minutes', async () => {
      const { id } = await create();
      const messageId = await image();
      await register(messageId);
      const link = `https://bucket.test/restaurantes/${restaurantId}/${messageId}.jpg?expires=300`;

      expect(await receiptUrl(id)).toBe(link);
      await markPaid(id);
      expect(await receiptUrl(id)).toBe(link);
      expect(await receiptUrl(randomUUID())).toBeNull();
    });

    it('S14 there is no link while the file is not stored', async () => {
      const { id } = await create();
      await register(await image({ mediaKey: null }));

      expect(await receiptUrl(id)).toBeNull();
    });

    it('T-36 there is no link to a file of another restaurant, and it is an error', async () => {
      const { id } = await create();
      await register(await image({ mediaKey: `restaurantes/${randomUUID()}/nota.jpg` }));
      lines.length = 0;

      expect(await receiptUrl(id)).toBeNull();
      expect(lines.map((line) => JSON.parse(line) as unknown)).toMatchObject([
        { level: 'error', restaurant_id: restaurantId, order_id: id },
      ]);
    });
  });

  it('S17 nobody moves an order outside the table, not even by mistake', async () => {
    const { id } = await create();
    const by = { kind: 'customer', customerId: draft.customerId };
    const before = await stored();

    await expect(
      inRestaurant((context) =>
        orders.transition(context, {
          orderId: id,
          by,
          to: 'delivered',
        } as unknown as TransitionRequest),
      ),
    ).rejects.toThrow('no está en la tabla');
    expect(await stored()).toEqual(before);
  });

  it('T-32 leaves in the logs who did what, once for each change', async () => {
    const { id } = await create();
    const messageId = await image();
    lines.length = 0;

    await register(messageId);
    await register(messageId);
    await markPaid(id);
    await markPaid(id);

    const ids = {
      restaurant_id: restaurantId,
      conversation_id: draft.conversationId,
      order_id: id,
      message: 'Cambió el pago de un pedido',
    };
    const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(logged).toMatchObject([
      { ...ids, status: 'receipt_received', message_id: messageId },
      { ...ids, status: 'paid', staff_user_id: staffUserId },
    ]);
    expect(logged[0]).not.toHaveProperty('staff_user_id');
    expect(lines.join('')).not.toMatch(/Calle|cebolla|Hamburguesa|wamid/);
  });
});
