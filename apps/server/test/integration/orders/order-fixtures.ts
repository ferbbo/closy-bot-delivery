import { randomUUID } from 'node:crypto';

import { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import type { FakeOrderEvent } from '../../../src/modules/orders/fake-orders.js';
import type { OrderContent } from '../../../src/modules/orders/orders.js';
import { PostgresOrders } from '../../../src/modules/orders/postgres-orders.js';
import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../../src/platform/logging/log-writer.js';
import {
  type Draft,
  exampleContent,
  type OrdersHarness,
} from '../../support/contracts/orders-harness.js';
import {
  configureRestaurant,
  createConversation,
  createRestaurant,
  createStaffUser,
} from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

let lastPhone = 573_200_000_000;
const newPhone = () => (lastPhone += 1).toString();

export function loggerTo(lines: string[], clock: Clock): AppLogger {
  const write = (line: string) => lines.push(line);
  return new AppLogger(new LogWriter({ clock, level: 'debug', json: true, secrets: [], write }));
}

/** The dishes and the zone that the contents of the tests name. */
export async function createMenu(db: TestDatabase, restaurantId: string): Promise<OrderContent> {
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
export async function createDraft(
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

export interface StoredEvent {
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
export async function storedEvents(db: TestDatabase, orderId: string): Promise<StoredEvent[]> {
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

/** `PostgresOrders` with fakes around it, for its own contract and the one of the payments. */
export async function postgresOrdersHarness(): Promise<OrdersHarness & { db: TestDatabase }> {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  const kitchen = new FakeKitchen(alerts);
  const outbox = new FakeOutbox(alerts);
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const menus = new Map<string, OrderContent>();
  return {
    db,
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
}
