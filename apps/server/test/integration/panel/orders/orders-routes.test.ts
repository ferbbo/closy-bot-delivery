import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { Kitchen } from '../../../../src/modules/kitchen/kitchen.js';
import { PanelDestination } from '../../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../../src/modules/kitchen/postgres-kitchen.js';
import { type Order, type OrderContent, Orders } from '../../../../src/modules/orders/orders.js';
import { Payments } from '../../../../src/modules/orders/payments.js';
import { PostgresOrders } from '../../../../src/modules/orders/postgres-orders.js';
import { PostgresPayments } from '../../../../src/modules/orders/postgres-payments.js';
import { PostgresOutbox } from '../../../../src/modules/outbox/postgres-outbox.js';
import type { StaffSession } from '../../../../src/panel/access/panel-access.js';
import type { OrderConflict } from '../../../../src/panel/api/orders.js';
import { OrderViews } from '../../../../src/panel/order-views/order-views.js';
import type { OrderCard, ReceiptView } from '../../../../src/panel/orders/api.js';
import {
  ENDED_ORDERS_MS,
  OrdersController,
} from '../../../../src/panel/orders/orders.controller.js';
import { StaffNames } from '../../../../src/panel/staff-names/staff-names.js';
import { FakePanelAlerts } from '../../../../src/platform/alerts/fake-panel-alerts.js';
import { Clock } from '../../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../../src/platform/database/database.js';
import { FakeBucket } from '../../../../src/platform/storage/fake-bucket.js';
import { newTurn } from '../../../support/contracts/orders-harness.js';
import { type PanelApp, startPanelApp } from '../../../support/panel/panel-app.js';
import { createDraft, createMenu, loggerTo, storedEvents } from '../../orders/order-fixtures.js';
import { createRestaurant, createStaffUser } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

/** The routes over HTTP, with the real modules and Postgres. */
describe('/api/panel/orders', () => {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const alerts = new FakePanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const logger = loggerTo([], clock);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
  const payments = new PostgresPayments(orders, outbox, alerts, clock, logger, new FakeBucket());
  let db: TestDatabase;
  let app: PanelApp;
  let restaurantId: string;
  let content: OrderContent;
  let ana: StaffSession;
  let luis: StaffSession;

  beforeAll(async () => {
    db = await createTestDatabase();
    app = await startPanelApp({
      controllers: [OrdersController],
      providers: [
        OrderViews,
        StaffNames,
        { provide: Orders, useValue: orders },
        { provide: Payments, useValue: payments },
        { provide: Kitchen, useValue: kitchen },
        { provide: Clock, useValue: clock },
      ],
      database: db.database,
      clock,
    });
  });

  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  beforeEach(async () => {
    ({ restaurantId } = await createRestaurant(db.owner));
    content = await createMenu(db, restaurantId);
    ana = await addStaff('Ana');
    luis = await addStaff('Luis');
    alerts.published.length = 0;
  });

  const addStaff = async (name: string): Promise<StaffSession> => {
    const staffUserId = await createStaffUser(db.owner, restaurantId);
    await db.owner.query('UPDATE staff_users SET name = $2 WHERE id = $1', [staffUserId, name]);
    return app.access.add({ restaurantId, staffUserId, name });
  };

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const create = async (
    changes: Partial<OrderContent> = {},
    customer?: { customerId: string; conversationId: string },
  ): Promise<Order> => {
    clock.advance(1_000);
    const draft = await createDraft(db, restaurantId, { ...content, ...changes }, customer);
    const takenBy = { kind: 'bot', turn: newTurn() } as const;
    const { order } = await inRestaurant((context) =>
      orders.create(context, { ...draft, takenBy }),
    );
    return order;
  };

  /** Over the 300.000 that need a person. */
  const createLarge = () =>
    create({ items: content.items.map((item) => ({ ...item, quantity: 20 })) });

  const sendImage = async ({ conversationId, customerId }: Order): Promise<string> => {
    const id = randomUUID();
    await inRestaurant(async (context) => {
      await context.tx.message.create({
        data: {
          id,
          restaurantId,
          conversationId,
          author: 'customer',
          kind: 'image',
          whatsappMessageId: `wamid.${id}`,
          mediaKey: `restaurantes/${restaurantId}/${id}.jpg`,
        },
      });
      await payments.registerReceipt(context, { customerId, messageId: id });
    });
    return id;
  };

  const list = async (as = ana) => (await app.request('orders', { as })).body as OrderCard[];
  const get = async (orderId: string) =>
    (await app.request(`orders/${orderId}`, { as: ana })).body as OrderCard;
  const put = (path: string, body: unknown, as = ana) =>
    app.request(`orders/${path}`, { as, method: 'PUT', body });
  const alertsOf = (orderId: string) =>
    alerts.published.flatMap(({ alert }) =>
      'orderId' in alert && alert.orderId === orderId ? [alert.kind] : [],
    );

  describe('GET orders', () => {
    it('F-09 brings each order with its ticket, from the oldest', async () => {
      const first = await create();
      const large = await createLarge();

      const cards = await list();

      expect(cards.map(({ order }) => order.id)).toEqual([first.id, large.id]);
      expect(cards[0]).toMatchObject({
        order: {
          status: 'confirmed',
          items: [{ name: 'Hamburguesa', notes: 'Sin cebolla' }, { name: 'Papas' }],
          address: 'Calle 1 # 2-3, Centro',
          total: 67_000,
          paymentMethod: 'cash',
        },
        ticket: { isCalling: true, lastSeen: null },
      });
      expect(cards[1]).toMatchObject({
        order: { status: 'pending_approval', hold: 'large_order' },
        ticket: null,
      });
    });

    it('D-171 says how long each one has waited, by the clock of the api', async () => {
      const first = await create();
      clock.advance(9 * 60_000);
      const second = await create();
      clock.advance(60_000);

      const waited = (await list()).map(({ order, waitedMs }) => [order.id, waitedMs]);

      expect(waited).toEqual([
        [first.id, 10 * 60_000 + 1_000],
        [second.id, 60_000],
      ]);
      expect((await get(first.id)).waitedMs).toBe(10 * 60_000 + 1_000);
    });

    it('keeps what ended for a while, and what goes on forever', async () => {
      const waiting = await create();
      const cancelled = await create();
      await put(`${cancelled.id}/status`, { to: 'cancelled', reason: 'Se acabó el pan' });

      clock.advance(ENDED_ORDERS_MS);
      expect((await list()).map(({ order }) => order.id)).toEqual([waiting.id, cancelled.id]);

      clock.advance(1);
      expect((await list()).map(({ order }) => order.id)).toEqual([waiting.id]);
      expect(await get(cancelled.id)).toMatchObject({ order: { status: 'cancelled' } });
    });

    it('a cancelled order nobody saw calls nobody', async () => {
      const { id } = await create();

      await put(`${id}/status`, { to: 'cancelled', reason: 'Se acabó el pan' });

      expect((await get(id)).ticket).toMatchObject({ isCalling: false, lastSeen: null });
    });

    it('T-23 shows that the customer cancelled, after alerting', async () => {
      const { id, customerId } = await create();

      await inRestaurant((context) =>
        orders.transition(context, {
          orderId: id,
          by: { kind: 'customer', customerId },
          to: 'cancelled',
        }),
      );

      expect(alertsOf(id)).toEqual(['kitchen_ticket_published', 'order_cancelled_by_customer']);
      expect(await get(id)).toMatchObject({
        order: { status: 'cancelled', lastChange: { by: 'customer' } },
      });
    });
  });

  describe('PUT orders/:id/status', () => {
    it('F-10 takes the order from its approval to its delivery, and says who did it', async () => {
      const { id } = await createLarge();

      const approved = await put(`${id}/status`, { to: 'confirmed' });
      expect(approved).toMatchObject({
        status: 200,
        body: {
          order: { status: 'confirmed', lastChange: { by: 'staff', staffName: 'Ana' } },
          ticket: { isCalling: true },
        },
      });
      for (const to of ['preparing', 'on_the_way', 'delivered']) {
        expect(await put(`${id}/status`, { to }, luis)).toMatchObject({
          status: 200,
          body: { order: { status: to, lastChange: { by: 'staff', staffName: 'Luis' } } },
        });
      }

      const events = await storedEvents(db, id);
      expect(events.map(({ to, staffUserId }) => [to, staffUserId])).toEqual([
        ['pending_approval', null],
        ['confirmed', ana.staffUserId],
        ['preparing', luis.staffUserId],
        ['on_the_way', luis.staffUserId],
        ['delivered', luis.staffUserId],
      ]);
    });

    it('T-20 of two at once, one passes and the other learns who did it', async () => {
      const { id } = await create();

      const answers = await Promise.all(
        [ana, luis].map(async (as) => ({
          as,
          answer: await put(`${id}/status`, { to: 'preparing' }, as),
        })),
      );

      const winner = answers.find(({ answer }) => answer.status === 200);
      const loser = answers.find(({ answer }) => answer.status === 409);
      expect(loser?.answer.body as OrderConflict).toMatchObject({
        code: 'not_allowed',
        order: { id, status: 'preparing', lastChange: { by: 'staff', staffName: winner?.as.name } },
      });
      expect((await storedEvents(db, id)).map(({ to }) => to)).toEqual(['confirmed', 'preparing']);
    });

    it('D-156 whoever moves the order has seen the ticket that was on their screen', async () => {
      const { id } = await create();
      const seenVersion = (await get(id)).ticket?.version;

      const { body } = await put(`${id}/status`, { to: 'preparing', seenVersion });

      expect(body).toMatchObject({ ticket: { isCalling: false, lastSeen: { byName: 'Ana' } } });
    });

    it('D-156 a change they did not see keeps calling', async () => {
      const order = await create();
      const seenVersion = (await get(order.id)).ticket?.version;
      await modify(order);

      const { body } = await put(`${order.id}/status`, { to: 'preparing', seenVersion });

      expect(body).toMatchObject({
        order: { status: 'preparing' },
        ticket: { isCalling: true, lastSeen: null },
      });
    });

    it('D-77 does not cancel or reject without a reason, and tells it to the customer', async () => {
      const { id, conversationId } = await create();
      for (const reason of [undefined, '  ', '\u200b', 'a'.repeat(201)]) {
        expect(await put(`${id}/status`, { to: 'rejected', reason })).toMatchObject({
          status: 400,
          body: { code: 'invalid_request', fields: ['reason'] },
        });
      }

      await put(`${id}/status`, { to: 'rejected', reason: 'Se acabó el pan' });

      const messages = await inRestaurant(({ tx }) =>
        tx.outboxMessage.findMany({ where: { restaurantId, conversationId } }),
      );
      expect(messages.map(({ text }) => text).join('\n')).toContain('Se acabó el pan');
    });

    it('refuses what is not a status of the panel, and what is not an order', async () => {
      const { id } = await create();

      expect((await put(`${id}/status`, { to: 'pending_approval' })).status).toBe(400);
      expect((await put('no-es-un-id/status', { to: 'preparing' })).status).toBe(400);
      expect((await put(`${randomUUID()}/status`, { to: 'preparing' })).status).toBe(404);
    });
  });

  const modify = async (order: Order) => {
    clock.advance(1_000);
    const { outcome } = await inRestaurant((context) =>
      orders.modify(context, {
        orderId: order.id,
        customerId: order.customerId,
        content: { ...content, address: 'Carrera 7 # 8-9' },
        turn: newTurn(),
      }),
    );
    expect(outcome).toBe('modified');
  };

  describe('PUT orders/:id/ticket/seen', () => {
    it('F-09 calls until somebody sees it, and again after a change', async () => {
      const order = await create();
      const { ticket } = await get(order.id);

      const seen = await put(`${order.id}/ticket/seen`, { version: ticket?.version });
      expect(seen).toMatchObject({
        status: 200,
        body: { ticket: { isCalling: false, lastSeen: { byName: 'Ana' } } },
      });
      await put(`${order.id}/ticket/seen`, { version: ticket?.version }, luis);
      expect((await get(order.id)).ticket?.lastSeen?.byName).toBe('Ana');

      await modify(order);
      expect(await list()).toMatchObject([
        {
          order: { address: 'Carrera 7 # 8-9' },
          ticket: { isCalling: true, lastSeen: { byName: 'Ana' } },
        },
      ]);
      const late = await put(`${order.id}/ticket/seen`, { version: ticket?.version });
      expect(late).toMatchObject({ status: 200, body: { ticket: { isCalling: true } } });
    });

    it('needs a version, and an order that has a ticket', async () => {
      const { id } = await createLarge();

      expect((await put(`${id}/ticket/seen`, {})).status).toBe(400);
      expect((await put(`${id}/ticket/seen`, { version: 'ayer' })).status).toBe(400);
      const version = clock.now().toISOString();
      expect((await put(`${id}/ticket/seen`, { version })).status).toBe(404);
    });
  });

  describe('receipts', () => {
    const receiptOf = async (orderId: string) =>
      (await app.request(`orders/${orderId}/receipt`, { as: ana })).body as ReceiptView;

    it('F-25 gives the image, and the other orders it could be of', async () => {
      const delivered = await create();
      const paid = await create({}, delivered);
      await inRestaurant((context) =>
        payments.markPaid(context, {
          orderId: paid.id,
          paidWith: 'cash',
          staffUserId: ana.staffUserId,
        }),
      );
      const cancelled = await create({}, delivered);
      await put(`${cancelled.id}/status`, { to: 'cancelled', reason: 'Se acabó el pan' });
      const newest = await create({}, delivered);
      await create(); // Of someone else.
      const messageId = await sendImage(newest);

      const receipt = await receiptOf(newest.id);

      expect(receipt.url).toContain(`restaurantes/${restaurantId}/${messageId}.jpg`);
      expect(receipt.assignableTo.map(({ id }) => id)).toEqual([delivered.id]);
      expect((await receiptOf(delivered.id)).url).toBeNull();
    });

    it('F-25 moves the image to the order that they choose', async () => {
      const first = await create();
      const second = await create({}, first);
      const messageId = await sendImage(second);

      const { status, body } = await put(`${first.id}/receipt`, { messageId });

      expect(status).toBe(200);
      expect(body).toMatchObject({
        order: { payment: { status: 'receipt_received', receiptMessageId: messageId } },
      });
      expect((await get(second.id)).order.payment.status).toBe('pending');
    });

    it('does not move it to a paid order, nor to the one of someone else', async () => {
      const first = await create();
      const second = await create({}, first);
      const messageId = await sendImage(second);
      const stranger = await create();
      await inRestaurant((context) =>
        payments.markPaid(context, {
          orderId: first.id,
          paidWith: 'nequi',
          staffUserId: luis.staffUserId,
        }),
      );

      expect(await put(`${first.id}/receipt`, { messageId })).toMatchObject({
        status: 409,
        body: { code: 'already_paid', order: { payment: { paidByName: 'Luis' } } },
      });
      expect((await put(`${stranger.id}/receipt`, { messageId })).status).toBe(404);
      expect((await put(`${first.id}/receipt`, { messageId: 'x' })).status).toBe(400);
    });
  });

  it('T-34 T-36 another restaurant does not see nor touch anything', async () => {
    const order = await create();
    const messageId = await sendImage(order);
    const version = (await get(order.id)).ticket?.version;
    const other = await createRestaurant(db.owner);
    const stranger = app.access.add({
      restaurantId: other.restaurantId,
      staffUserId: other.staffUserId,
    });

    expect(await list(stranger)).toEqual([]);
    const answers = await Promise.all([
      app.request(`orders/${order.id}`, { as: stranger }),
      app.request(`orders/${order.id}/receipt`, { as: stranger }),
      put(`${order.id}/status`, { to: 'preparing' }, stranger),
      put(`${order.id}/ticket/seen`, { version }, stranger),
      put(`${order.id}/receipt`, { messageId }, stranger),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
    expect(await get(order.id)).toMatchObject({
      order: { status: 'confirmed' },
      ticket: { isCalling: true },
    });
  });
});
