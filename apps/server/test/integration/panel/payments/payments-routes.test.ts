import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { PanelDestination } from '../../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../../src/modules/kitchen/postgres-kitchen.js';
import type {
  Order,
  OrderContent,
  TransitionRequest,
} from '../../../../src/modules/orders/orders.js';
import { Payments } from '../../../../src/modules/orders/payments.js';
import { PostgresOrders } from '../../../../src/modules/orders/postgres-orders.js';
import { PostgresPayments } from '../../../../src/modules/orders/postgres-payments.js';
import { PostgresOutbox } from '../../../../src/modules/outbox/postgres-outbox.js';
import type { StaffSession } from '../../../../src/panel/access/panel-access.js';
import type { OrderConflict, OrderView } from '../../../../src/panel/api/orders.js';
import { OrderViews } from '../../../../src/panel/order-views/order-views.js';
import { PaymentsController } from '../../../../src/panel/payments/payments.controller.js';
import { StaffNames } from '../../../../src/panel/staff-names/staff-names.js';
import { FakePanelAlerts } from '../../../../src/platform/alerts/fake-panel-alerts.js';
import { FakeClock } from '../../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../../src/platform/database/database.js';
import { newTurn } from '../../../support/contracts/orders-harness.js';
import { type PanelApp, startPanelApp } from '../../../support/panel/panel-app.js';
import { createDraft, createMenu, loggerTo, storedEvents } from '../../orders/order-fixtures.js';
import { configureRestaurant, createRestaurant, createStaffUser } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

describe('routes of the payments', () => {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const alerts = new FakePanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const logger = loggerTo([], clock);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
  const payments = new PostgresPayments(orders, outbox, alerts, clock, logger);
  let db: TestDatabase;
  let app: PanelApp;
  let restaurantId: string;
  let content: OrderContent;
  let ana: StaffSession;
  let luis: StaffSession;

  beforeAll(async () => {
    db = await createTestDatabase();
    app = await startPanelApp({
      controllers: [PaymentsController],
      providers: [OrderViews, StaffNames, { provide: Payments, useValue: payments }],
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
  });

  const addStaff = async (name: string): Promise<StaffSession> => {
    const staffUserId = await createStaffUser(db.owner, restaurantId);
    await db.owner.query('UPDATE staff_users SET name = $2 WHERE id = $1', [staffUserId, name]);
    return app.access.add({ restaurantId, staffUserId, name });
  };

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  /** An order that went through those statuses after being created. */
  const create = async (...statuses: TransitionRequest['to'][]): Promise<Order> => {
    clock.advance(1_000);
    const draft = await createDraft(db, restaurantId, content);
    const takenBy = { kind: 'bot', turn: newTurn() } as const;
    let { order } = await inRestaurant((context) => orders.create(context, { ...draft, takenBy }));
    for (const to of statuses) {
      const by = { kind: 'staff', staffUserId: ana.staffUserId } as const;
      const request: TransitionRequest =
        to === 'cancelled' || to === 'rejected'
          ? { orderId: order.id, by, to, reason: 'Se acabó el pan' }
          : { orderId: order.id, by, to };
      const result = await inRestaurant((context) => orders.transition(context, request));
      if (result.outcome !== 'changed') {
        throw new Error(`El pedido no pasó a ${to}`);
      }
      order = result.order;
    }
    return order;
  };
  const createDelivered = () => create('preparing', 'on_the_way', 'delivered');

  const receivables = async (as = ana) =>
    (await app.request('payments', { as })).body as OrderView[];
  const markPaid = (orderId: string, body: unknown, as = ana) =>
    app.request(`payments/${orderId}`, { as, method: 'PUT', body });

  it('T-40 lists what was delivered and not paid, from the oldest, until it is marked', async () => {
    await create('preparing', 'on_the_way');
    const first = await createDelivered();
    const second = await createDelivered();
    expect((await receivables()).map(({ id }) => id)).toEqual([first.id, second.id]);

    const answer = await markPaid(first.id, { paidWith: 'nequi' });

    expect(answer).toMatchObject({
      status: 200,
      body: {
        id: first.id,
        status: 'delivered',
        // They had said cash: what counts is how it arrived.
        paymentMethod: 'cash',
        payment: {
          status: 'paid',
          paidWith: 'nequi',
          paidByName: 'Ana',
          paidAt: clock.now().toISOString(),
        },
      },
    });
    expect((await receivables()).map(({ id }) => id)).toEqual([second.id]);
  });

  it('T-40 the payment does not move the order, whatever its status', async () => {
    for (const order of [await create(), await create('preparing'), await create('cancelled')]) {
      const { status, body } = await markPaid(order.id, { paidWith: 'cash' });

      expect(status).toBe(200);
      expect(body).toMatchObject({ status: order.status, payment: { status: 'paid' } });
    }
    expect(await receivables()).toEqual([]);
  });

  it('F-28 the payment approves an order that only waited for it', async () => {
    await configureRestaurant(db.owner, restaurantId, { prepayment: 'new_customers' });
    const { id, status, hold } = await create();
    expect({ status, hold }).toEqual({ status: 'pending_approval', hold: 'prepayment' });

    const { body } = await markPaid(id, { paidWith: 'transfer' });

    expect(body).toMatchObject({ status: 'confirmed', hold: null, payment: { status: 'paid' } });
  });

  it('T-39 of two at once, one marks it and the other learns who did, and with what', async () => {
    const { id } = await createDelivered();

    const answers = await Promise.all([
      markPaid(id, { paidWith: 'cash' }, ana),
      markPaid(id, { paidWith: 'nequi' }, luis),
    ]);

    const [won, lost] = answers[0].status === 200 ? answers : [answers[1], answers[0]];
    expect([won.status, lost.status]).toEqual([200, 409]);
    const { payment } = won.body as OrderView;
    expect(lost.body as OrderConflict).toMatchObject({ code: 'already_paid', order: { payment } });
    const events = await storedEvents(db, id);
    expect(events.filter(({ kind }) => kind === 'payment')).toHaveLength(1);
  });

  it('refuses a method that does not exist, and what is not an order', async () => {
    const { id } = await createDelivered();

    for (const body of [{}, { paidWith: 'card' }, { paidWith: null }]) {
      expect(await markPaid(id, body)).toMatchObject({
        status: 400,
        body: { code: 'invalid_request', fields: ['paidWith'] },
      });
    }
    expect((await markPaid('no-es-un-id', { paidWith: 'cash' })).status).toBe(400);
    expect((await markPaid(randomUUID(), { paidWith: 'cash' })).status).toBe(404);
    expect(await receivables()).toHaveLength(1);
  });

  it('T-34 another restaurant does not see nor mark anything', async () => {
    const { id } = await createDelivered();
    const other = await createRestaurant(db.owner);
    const stranger = app.access.add({
      restaurantId: other.restaurantId,
      staffUserId: other.staffUserId,
    });

    expect(await receivables(stranger)).toEqual([]);
    expect((await markPaid(id, { paidWith: 'cash' }, stranger)).status).toBe(404);
    expect(await receivables()).toMatchObject([{ id, payment: { status: 'pending' } }]);
  });
});
