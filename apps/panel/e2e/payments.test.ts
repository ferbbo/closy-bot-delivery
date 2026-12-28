import { randomUUID } from 'node:crypto';

import type { Page, Route } from '@playwright/test';

import { PanelDestination } from '../../server/src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../server/src/modules/kitchen/postgres-kitchen.js';
import type { Order } from '../../server/src/modules/orders/orders.js';
import { PostgresOrders } from '../../server/src/modules/orders/postgres-orders.js';
import { PostgresOutbox } from '../../server/src/modules/outbox/postgres-outbox.js';
import { PostgresPanelAlerts } from '../../server/src/platform/alerts/postgres-panel-alerts.js';
import { SystemClock } from '../../server/src/platform/clock/clock.js';
import type { RestaurantContext } from '../../server/src/platform/database/database.js';
import {
  createDraft,
  createMenu,
  loggerTo,
} from '../../server/test/integration/orders/order-fixtures.js';
import { configureRestaurant } from '../../server/test/integration/support/fixtures.js';
import type { TestDatabase } from '../../server/test/integration/support/test-database.js';
import { newTurn } from '../../server/test/support/contracts/orders-harness.js';
import { expect, signIn, type Staff, test as base } from './support/panel-test.js';

/** The orders, in the same database as the `api`. */
interface Shop {
  create: () => Promise<Order>;
  /** By that person, step by step. */
  deliver: (order: Order, staff: Staff) => Promise<void>;
  createDelivered: (staff: Staff) => Promise<Order>;
  /** By its customer. */
  cancel: (order: Order) => Promise<void>;
  /** How it is stored. */
  stateOf: (order: Order) => Promise<{ status: string; payment: string; paidWith: string | null }>;
}

const test = base.extend<{ shop: Shop }>({
  shop: async ({ db, restaurant: { restaurantId } }, use) => {
    await use(await shopOf(db, restaurantId));
  },
});

test('T-40: what is delivered and not paid is listed until somebody marks it', async ({
  page,
  staff,
  shop,
}) => {
  await signIn(page, staff);
  await openReceivables(page);
  await expect(page.getByText('Todo lo entregado está pagado')).toBeVisible();

  const first = await shop.createDelivered(staff);
  const second = await shop.createDelivered(staff);

  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').first()).toContainText(first.code);
  await expect(page.getByRole('link', { name: 'Por cobrar' })).toContainText('2');
  for (const text of ['$67.000', 'Calle 1 # 2-3, Centro', 'Entregado el', 'Paga con: Efectivo']) {
    await expect(cardOf(page, first)).toContainText(text);
  }

  await markPaid(cardOf(page, first), 'Nequi');

  await expect(cardOf(page, first)).toHaveCount(0);
  await expect(cardOf(page, second)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await shop.stateOf(first)).toEqual({
    status: 'delivered',
    payment: 'paid',
    paidWith: 'nequi',
  });
});

test('T-40: next to the order, the payment does not move it and says who marked it', async ({
  page,
  staff,
  shop,
}) => {
  const order = await shop.create();
  await signIn(page, staff);
  await page.goto(`/#/pedidos/${order.id}`);
  const payment = page.getByRole('region', { name: 'Pago' });
  await payment.getByRole('button', { name: 'Marcar pagado' }).click();
  await page.getByRole('button', { name: 'Dejarlo como está' }).click();
  await expect(payment).toContainText('Sin pagar');

  await markPaid(payment, 'Transferencia');

  await expect(payment).toContainText(`${staff.name} lo marcó pagado con Transferencia el`);
  await expect(payment.getByRole('button', { name: 'Marcar pagado' })).toHaveCount(0);
  await expect(payment).not.toContainText('Sin pagar');
  expect(await shop.stateOf(order)).toMatchObject({ status: 'confirmed', payment: 'paid' });
});

test('F-28: marking it paid approves the order that only waited for that', async ({
  page,
  db,
  restaurant,
  staff,
  shop,
}) => {
  await configureRestaurant(db.owner, restaurant.restaurantId, { prepayment: 'new_customers' });
  const order = await shop.create();
  await signIn(page, staff);
  await page.goto(`/#/pedidos/${order.id}`);
  await expect(page.getByText('Espera el pago')).toBeVisible();

  await markPaid(page.getByRole('region', { name: 'Pago' }), 'Nequi');

  await expect(page.getByText(`Confirmado. Lo marcó ${staff.name}`)).toBeVisible();
  expect(await shop.stateOf(order)).toMatchObject({ status: 'confirmed', payment: 'paid' });
});

test('T-39: who was late learns who marked it, when and with what', async ({
  page,
  browser,
  baseURL,
  restaurant,
  staff,
  shop,
}) => {
  const order = await shop.createDelivered(staff);
  await signIn(page, staff);
  await openReceivables(page);
  const lateContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const latePage = await lateContext.newPage();
  await signIn(latePage, await restaurant.addStaff('Beto Encargado'));
  await openReceivables(latePage);
  await cardOf(latePage, order).getByRole('button', { name: 'Marcar pagado' }).click();

  await markPaid(cardOf(page, order), 'Nequi');

  // It leaves the list of the other tablet, but not what they were doing.
  await expect(latePage.getByRole('article')).toHaveCount(0);
  await latePage.getByRole('dialog').getByRole('button', { name: 'Efectivo' }).click();
  const dialog = latePage.getByRole('dialog');
  await expect(dialog).toContainText(
    `Ya estaba pagado. ${staff.name} lo marcó pagado con Nequi el`,
  );
  await dialog.getByRole('button', { name: 'Entendido' }).click();
  await expect(latePage.getByRole('dialog')).toHaveCount(0);
  expect(await shop.stateOf(order)).toMatchObject({ paidWith: 'nequi' });
  await lateContext.close();
});

const LOST_ANSWERS = [
  { name: 'that never comes', answer: (route: Route) => route.abort() },
  // Whatever is between the tablet and the `api`, when it gives up on it.
  { name: 'that a proxy replaces', answer: (route: Route) => route.fulfill({ status: 502 }) },
];
for (const { name, answer } of LOST_ANSWERS) {
  test(`an answer ${name} can be asked for again, and does not mark it twice`, async ({
    page,
    staff,
    shop,
  }) => {
    const order = await shop.createDelivered(staff);
    await signIn(page, staff);
    await openReceivables(page);
    await page.route(`**/api/panel/payments/${order.id}`, async (route) => {
      await route.fetch();
      await answer(route);
    });

    await markPaid(cardOf(page, order), 'Efectivo');

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('si ya había quedado pagado, te lo dice');
    await page.unroute(`**/api/panel/payments/${order.id}`);
    await dialog.getByRole('button', { name: 'Efectivo' }).click();
    await expect(dialog).toContainText(`Ya estaba pagado. ${staff.name} lo marcó`);
  });
}

test('without any alert, each screen still shows what was just marked', async ({
  page,
  staff,
  shop,
}) => {
  const delivered = await shop.createDelivered(staff);
  const cancelled = await shop.create();
  await shop.cancel(cancelled);
  await page.route('**/api/panel/live', (route) => route.abort());
  await signIn(page, staff);

  await openReceivables(page);
  await markPaid(cardOf(page, delivered), 'Efectivo');
  await expect(page.getByText('Todo lo entregado está pagado')).toBeVisible();

  await page.goto(`/#/pedidos/${cancelled.id}`);
  const payment = page.getByRole('region', { name: 'Pago' });
  await payment.getByRole('button', { name: 'Marcar pagado' }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'El pedido está cancelado: si pagó, el restaurante le devuelve el dinero',
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Nequi' }).click();
  await expect(payment).toContainText(`${staff.name} lo marcó pagado con Nequi`);
});

test('its dialog does not stay on top of another screen', async ({ page, staff, shop }) => {
  const order = await shop.createDelivered(staff);
  await signIn(page, staff);
  await openReceivables(page);
  await cardOf(page, order).getByRole('button', { name: 'Marcar pagado' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();

  await page.goBack();

  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

const cardOf = (page: Page, { code }: Order) =>
  page.getByRole('article', { name: `Pedido ${code}` });

async function openReceivables(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Por cobrar' }).click();
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
}

/** From wherever its button is. */
async function markPaid(from: ReturnType<typeof cardOf>, method: string): Promise<void> {
  await from.getByRole('button', { name: 'Marcar pagado' }).click();
  await from.page().getByRole('dialog').getByRole('button', { name: method }).click();
}

async function shopOf(db: TestDatabase, restaurantId: string): Promise<Shop> {
  const clock = new SystemClock();
  const alerts = new PostgresPanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, loggerTo([], clock));
  const content = await createMenu(db, restaurantId);
  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const create: Shop['create'] = async () => {
    const draft = await createDraft(db, restaurantId, content);
    const takenBy = { kind: 'bot', turn: newTurn() } as const;
    return inRestaurant(
      async (context) => (await orders.create(context, { ...draft, takenBy })).order,
    );
  };
  const deliver: Shop['deliver'] = async ({ id: orderId }, { username }) => {
    const { rows } = await db.owner.query<{ id: string }>(
      'SELECT id FROM staff_users WHERE username = $1',
      [username],
    );
    const by = { kind: 'staff', staffUserId: rows[0]?.id ?? randomUUID() } as const;
    for (const to of ['preparing', 'on_the_way', 'delivered'] as const) {
      const { outcome } = await inRestaurant((context) =>
        orders.transition(context, { orderId, by, to }),
      );
      expect(outcome).toBe('changed');
    }
  };
  return {
    create,
    deliver,
    createDelivered: async (staff) => {
      const order = await create();
      await deliver(order, staff);
      return order;
    },
    cancel: async ({ id: orderId, customerId }) => {
      const by = { kind: 'customer', customerId } as const;
      const { outcome } = await inRestaurant((context) =>
        orders.transition(context, { orderId, by, to: 'cancelled' }),
      );
      expect(outcome).toBe('changed');
    },
    stateOf: ({ id }) =>
      inRestaurant(async ({ tx }) => {
        const { status, paymentStatus, paidWith } = await tx.order.findUniqueOrThrow({
          where: { id, restaurantId },
        });
        return { status, payment: paymentStatus, paidWith };
      }),
  };
}
