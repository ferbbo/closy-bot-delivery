import { randomUUID } from 'node:crypto';

import type { BrowserContext, Locator, Page } from '@playwright/test';

import { PanelDestination } from '../../server/src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../server/src/modules/kitchen/postgres-kitchen.js';
import type { Order, OrderContent } from '../../server/src/modules/orders/orders.js';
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
import type { TestDatabase } from '../../server/test/integration/support/test-database.js';
import { newTurn } from '../../server/test/support/contracts/orders-harness.js';
import { expect, signIn, test as base } from './support/panel-test.js';

type Customer = Pick<Order, 'customerId' | 'conversationId'>;

/** What the bot does with the orders, in the same database as the `api`. */
interface Bot {
  create: (changes?: Partial<OrderContent>, customer?: Customer) => Promise<Order>;
  /** Over the 300.000 that need a person. */
  createLarge: () => Promise<Order>;
  modify: (order: Order, changes: Partial<OrderContent>) => Promise<void>;
  cancel: (order: Order) => Promise<void>;
  /** The customer sends the image of a transfer, which joins that order. */
  sendReceipt: (order: Order) => Promise<void>;
  /** What was written to them. */
  messagesTo: (order: Order) => Promise<string[]>;
}

const test = base.extend<{ bot: Bot }>({
  bot: async ({ db, restaurant: { restaurantId } }, use) => {
    await use(await botOf(db, restaurantId));
  },
  page: async ({ page }, use) => {
    await countNotes(page.context());
    await use(page);
  },
});

test('F-09: the ticket arrives live and calls until somebody sees it on any tablet', async ({
  page,
  browser,
  baseURL,
  restaurant,
  staff,
  bot,
}) => {
  await signIn(page, staff);
  const otherContext = await browser.newContext({ baseURL: baseURL ?? '' });
  await countNotes(otherContext);
  const otherPage = await otherContext.newPage();
  await signIn(otherPage, await restaurant.addStaff('Beto Encargado'));
  await openKitchen(page);
  await openKitchen(otherPage);
  await expect(page.getByText('No hay pedidos en curso')).toBeVisible();
  expect(await notesOf(page)).toBe(0);

  const order = await bot.create();

  const ticket = ticketOf(page, order);
  for (const text of [
    'Comanda nueva',
    '2 Hamburguesa',
    'Queso',
    'Sin cebolla',
    '1 Papas',
    'Calle 1 # 2-3, Centro',
    '$67.000',
    'Efectivo',
  ]) {
    await expect(ticket).toContainText(text);
  }
  await expect(page.getByRole('article')).toHaveCount(1);
  await expectCalling(page);
  await expectCalling(otherPage);

  await ticketOf(otherPage, order).getByRole('button', { name: 'Ya la vi' }).click();

  await expect(ticket).not.toContainText('Comanda nueva');
  await expectSilence(page);
  await expectSilence(otherPage);

  await bot.modify(order, { address: 'Carrera 7 # 8-9' });

  await expect(ticket).toContainText('Cambió después de que Beto Encargado la vio');
  await expect(ticket).toContainText('Carrera 7 # 8-9');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expectCalling(page);
  await otherContext.close();
});

test('F-10: from the approval to the delivery, one tap for each step', async ({
  page,
  staff,
  bot,
}) => {
  await signIn(page, staff);
  await openKitchen(page);
  const order = await bot.createLarge();
  const inStatus = (status: string) => ticketOf(page, order).filter({ hasText: status });
  const counted = (label: string) => page.getByRole('button', { name: label, exact: true });
  await expect(inStatus('Por aprobar')).toContainText('Es un pedido grande');
  await expect(counted('Por aprobar 1')).toBeVisible();
  await expect.poll(() => notesOf(page)).toBeGreaterThan(0);
  await expectSilence(page);

  await inStatus('Por aprobar').getByRole('button', { name: 'Aprobar' }).click();
  await expect(inStatus('Confirmado')).toContainText('Comanda nueva');
  await expect(counted('Por aprobar 0')).toBeVisible();
  await expect(counted('Confirmado 1')).toBeVisible();

  await inStatus('Confirmado').getByRole('button', { name: 'Empezar a preparar' }).click();
  await expect(inStatus('En preparación')).toBeVisible();
  // Whoever starts it has seen it.
  await expect(inStatus('En preparación')).not.toContainText('Comanda nueva');

  await inStatus('En preparación').getByRole('button', { name: 'Salió a domicilio' }).click();
  await inStatus('En camino').getByRole('button', { name: 'Marcar entregado' }).click();

  await expect(page.getByRole('article')).toHaveCount(0);
  await page.getByText('Terminados hace poco (1)').click();
  await page.getByRole('link', { name: order.code }).click();
  await expect(page.getByText(`Entregado. Lo marcó ${staff.name}`)).toBeVisible();
});

test('T-20: who was late learns how the order is and who did it', async ({
  page,
  browser,
  baseURL,
  restaurant,
  staff,
  bot,
}) => {
  const order = await bot.create();
  await signIn(page, staff);
  const lateContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const latePage = await lateContext.newPage();
  await signIn(latePage, await restaurant.addStaff('Beto Encargado'));
  await openKitchen(page);
  await openKitchen(latePage);
  const start = (tablet: Page) =>
    ticketOf(tablet, order).getByRole('button', { name: 'Empezar a preparar' });
  await expect(start(latePage)).toBeVisible();
  // It does not hear about the change before touching the same button.
  await latePage.route('**/api/panel/orders', (route) => route.abort());

  await start(page).click();
  await expect(start(page)).toHaveCount(0);
  await start(latePage).click();

  await expect(latePage.getByRole('alert').filter({ hasText: order.code })).toContainText(
    `alguien lo hizo antes. En preparación. Lo marcó ${staff.name}`,
  );
  await latePage.unroute('**/api/panel/orders');
  await expect(ticketOf(latePage, order)).toContainText('En preparación', { timeout: 10_000 });
  await expect(latePage.getByRole('article')).toHaveCount(1);
  await lateContext.close();
});

test('T-23: when the customer cancels, it sounds and says so until somebody answers', async ({
  page,
  staff,
  bot,
}) => {
  const order = await bot.create();
  await signIn(page, staff);
  await openKitchen(page);
  await ticketOf(page, order).getByRole('button', { name: 'Ya la vi' }).click();
  await expect(ticketOf(page, order)).not.toContainText('Comanda nueva');
  await expectSilence(page);
  const before = await notesOf(page);

  await bot.cancel(order);

  const notice = page.getByText(`El cliente canceló el pedido ${order.code}`);
  await expect(notice).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect.poll(() => notesOf(page)).toBeGreaterThan(before);
  await expectSilence(page);

  await page.getByRole('button', { name: 'Entendido' }).click();
  await expect(notice).toHaveCount(0);

  // It does not come back after looking at an order.
  await page.goto(`/#/pedidos/${order.id}`);
  await expect(page.getByText('Cancelado por el cliente')).toBeVisible();
  await openKitchen(page);
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('D-151: a ticket also calls from another screen, and says where it is', async ({
  page,
  staff,
  bot,
}) => {
  await signIn(page, staff);
  await page.getByRole('link', { name: 'Conversaciones' }).click();

  const order = await bot.create();

  await expectCalling(page);
  await page.getByRole('link', { name: 'Hay 1 pedido por ver' }).click();
  await expect(ticketOf(page, order)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Hay 1 pedido por ver' })).toHaveCount(0);
});

test('T-30: a ticket whose alert was lost appears and calls when the panel reconnects', async ({
  page,
  api,
  staff,
  bot,
}) => {
  await signIn(page, staff);
  await expect(page.getByText('No hay pedidos en curso')).toBeVisible();

  await api.stop();
  const order = await bot.create();
  await api.start();

  await expect(ticketOf(page, order)).toBeVisible({ timeout: 15_000 });
  await expectCalling(page);
});

test('T-31: what the customer wrote is shown as text', async ({ page, staff, bot }) => {
  const attack = '<img src=x onerror="document.title=\'robado\'">';
  await signIn(page, staff);
  await openKitchen(page);

  const order = await bot.create({ address: attack });

  await expect(ticketOf(page, order)).toContainText(attack);
  await ticketOf(page, order).getByRole('link', { name: 'Ver pedido' }).click();
  await expect(page.getByRole('region', { name: 'Cliente' })).toContainText(attack);
  await expect(page).toHaveTitle('Closy Delivery');
});

test('D-77: rejecting needs a reason, and the customer reads it', async ({ page, staff, bot }) => {
  const order = await bot.create();
  await signIn(page, staff);
  await openKitchen(page);
  await ticketOf(page, order).getByRole('link', { name: 'Ver pedido' }).click();

  await page.getByRole('button', { name: 'Cancelar el pedido' }).click();
  await page.getByRole('button', { name: 'Dejarlo como está' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Confirmado desde')).toBeVisible();

  // A very low screen: the dialog scrolls instead of leaving its title or its buttons outside.
  await page.setViewportSize({ width: 740, height: 260 });
  await page.getByRole('button', { name: 'Rechazar el pedido' }).click();
  await expect(page.getByRole('button', { name: 'Rechazar el pedido' })).toBeDisabled();
  // Once it stops growing into its place.
  await expect
    .poll(async () => {
      const box = await page.getByRole('dialog').boundingBox();
      return box !== null && box.y >= 0 && box.y + box.height <= 260;
    })
    .toBe(true);
  await page.getByLabel('El cliente lo lee en WhatsApp').fill('Se acabó el pan');
  await page.getByRole('button', { name: 'Rechazar el pedido' }).click();

  await expect(page.getByText(`Rechazado. Lo marcó ${staff.name}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancelar el pedido' })).toHaveCount(0);
  expect((await bot.messagesTo(order)).join('\n')).toContain('Se acabó el pan');
  await expectSilence(page);
});

test('F-25: the receipt is next to the order, and may be moved to another one', async ({
  page,
  staff,
  bot,
}) => {
  const first = await bot.create({ paymentMethod: 'nequi' });
  const second = await bot.create({ paymentMethod: 'nequi' }, first);
  await bot.sendReceipt(second);
  let hasImage = false;
  await page.route('https://bucket.test/**', (route) =>
    hasImage ? route.fulfill({ contentType: 'image/svg+xml', body: IMAGE }) : route.abort(),
  );
  await signIn(page, staff);
  await openKitchen(page);
  await expect(ticketOf(page, second)).toContainText('Comprobante recibido');
  await ticketOf(page, second).getByRole('link', { name: 'Ver pedido' }).click();

  await expect(page.getByText('No se pudo mostrar el comprobante')).toBeVisible();
  hasImage = true;
  await page.getByRole('button', { name: 'Intentar otra vez' }).click();
  const image = page.getByAltText('Comprobante que envió el cliente');
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

  await page.getByRole('button', { name: `Pasar al ${first.code}` }).click();

  await expect(image).toHaveCount(0);
  const payment = page.getByRole('region', { name: 'Pago' });
  await expect(payment).toContainText('Paga con: Nequi');
  await expect(payment).toContainText('Sin pagar');
  await expect(ticketOf(page, first)).toContainText('Comprobante recibido');
});

test('a page that nobody has touched says that it cannot sound', async ({ page, staff, bot }) => {
  await signIn(page, staff);
  await refuseSoundUntilClick(page);
  await page.reload();
  await expect(page.getByText(staff.name, { exact: true })).toBeVisible();
  await bot.create();
  const start = page.getByRole('button', { name: 'Activar el sonido de los pedidos' });
  await expect(start).toBeVisible();
  expect(await notesOf(page)).toBe(0);

  await start.click();

  await expect(start).toHaveCount(0);
  await expectCalling(page);
});

test('an order of long ago opens from its link, and one that does not exist says so', async ({
  page,
  db,
  staff,
  bot,
}) => {
  const order = await bot.create();
  await db.owner.query(
    `UPDATE orders SET status = 'delivered', updated_at = now() - interval '5 days' WHERE id = $1`,
    [order.id],
  );
  await signIn(page, staff);
  await expect(page.getByText('No hay pedidos en curso')).toBeVisible();

  await page.goto(`/#/pedidos/${order.id}`);
  await expect(page.getByRole('heading', { name: `Pedido ${order.code}` })).toBeVisible();

  await page.goto(`/#/pedidos/${randomUUID()}`);
  await expect(page.getByText('Ese pedido no existe')).toBeVisible();

  // Nor does it stay next to the list.
  await page.getByRole('link', { name: 'Pedidos' }).click();
  await expect(page.getByText('Ese pedido no existe')).toHaveCount(0);
});

test('a paid order says only how it was paid, even if they promised something else', async ({
  page,
  db,
  restaurant,
  staff,
  bot,
}) => {
  const order = await bot.create({ paymentMethod: 'cash' });
  await db.owner.query(
    `UPDATE orders SET payment_status = 'paid', paid_with = 'nequi', paid_at = now(),
       paid_by_staff_user_id = (SELECT id FROM staff_users WHERE restaurant_id = $1 LIMIT 1)
     WHERE id = $2`,
    [restaurant.restaurantId, order.id],
  );
  await signIn(page, staff);
  await openKitchen(page);

  await expect(ticketOf(page, order)).toContainText('Pagado con: Nequi');
  await expect(ticketOf(page, order)).not.toContainText('Efectivo');
  await ticketOf(page, order).getByRole('link', { name: 'Ver pedido' }).click();
  const payment = page.getByRole('region', { name: 'Pago' });
  await expect(payment).toContainText('Pagado con: Nequi');
  await expect(payment).not.toContainText('Efectivo');
});

test('D-171: the wait grows by itself, and its color says when it is too long', async ({
  page,
  db,
  staff,
  bot,
}) => {
  const order = await bot.create();
  await db.owner.query(
    `UPDATE orders SET created_at = now() - interval '16 minutes' WHERE id = $1`,
    [order.id],
  );
  await signIn(page, staff);
  await page.getByRole('region', { name: 'Comanda' }).waitFor();
  await ticketOf(page, order).getByRole('button', { name: 'Ya la vi' }).click();
  const wait = ticketOf(page, order).getByText('16min');
  await expect(wait).toHaveCSS('background-color', SLOW);
  // Nobody answers anymore: the tablet has to count alone.
  await page.route('**/api/panel/**', (route) => route.abort());

  await page.clock.fastForward(10 * 60_000);

  await expect(ticketOf(page, order).getByText('26min')).toHaveCSS('background-color', LATE);
});

test('D-172: the open order never changes by itself, whatever arrives or is filtered', async ({
  page,
  staff,
  bot,
}) => {
  const first = await bot.create();
  await signIn(page, staff);
  const open = (order: Order) => page.getByRole('heading', { name: `Pedido ${order.code}` });
  await expect(open(first)).toBeVisible();
  await ticketOf(page, first).getByRole('button', { name: 'Ya la vi' }).click();
  await expect(ticketOf(page, first)).not.toContainText('Comanda nueva');
  await expectSilence(page);
  await page.getByRole('button', { name: 'En camino' }).click();
  await expect(page.getByText('Ningún pedido en este estado')).toBeVisible();

  const second = await bot.create();

  // It sounds, so it is on the list although it is not on its way.
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(ticketOf(page, second)).toContainText('Comanda nueva');
  await expect(open(first)).toBeVisible();
  await expectCalling(page);
  await ticketOf(page, second).getByRole('button', { name: 'Ya la vi' }).click();
  await expect(page.getByText('Ningún pedido en este estado')).toBeVisible();
  await expectSilence(page);
  await expect(open(first)).toBeVisible();

  // Not even when it ends: another tap in the same place must not land on another order.
  const actions = page.getByRole('group', { name: 'Acciones del pedido' });
  for (const step of ['Empezar a preparar', 'Salió a domicilio', 'Marcar entregado']) {
    await actions.getByRole('button', { name: step }).click();
  }
  await expect(page.getByText(`Entregado. Lo marcó ${staff.name}`)).toBeVisible();
  await expect(open(first)).toBeVisible();
  await page.getByRole('button', { name: 'Todos' }).click();
  await ticketOf(page, second).getByRole('link', { name: second.code }).click();
  await expect(open(second)).toBeVisible();
});

test('D-172: each tablet remembers how it looks at the orders', async ({ page, staff, bot }) => {
  await bot.create();
  await signIn(page, staff);
  await expect(page.getByRole('button', { name: 'Lista' })).toHaveAttribute('aria-pressed', 'true');

  await openKitchen(page);
  await page.reload();

  await expect(page.getByRole('button', { name: 'Cocina' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('article').getByText('Sin cebolla')).toBeVisible();
});

test('on a phone, the list or the order, and nothing covers its main button', async ({
  page,
  restaurant,
  db,
  staff,
  bot,
}) => {
  const order = await bot.create();
  await db.database.withRestaurant(restaurant.restaurantId, ({ tx }) =>
    tx.conversation.update({
      where: { id: order.conversationId, restaurantId: restaurant.restaurantId },
      data: { mode: 'human', escalationReason: 'customer_request' },
    }),
  );
  await signIn(page, staff);
  const call = page.getByRole('link', { name: 'Hay 1 conversación por atender' });
  const start = page
    .getByRole('group', { name: 'Acciones del pedido' })
    .getByRole('button', { name: 'Empezar a preparar' });
  await expect(call).toBeVisible();
  await expect.poll(() => overlap(call, start)).toBe(false);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(start).toHaveCount(0);
  await ticketOf(page, order).getByRole('link', { name: order.code }).click();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(ticketOf(page, order)).toBeHidden();
  await expect.poll(() => overlap(call, start)).toBe(false);
  const menu = page.getByRole('navigation', { name: 'Pantallas' });
  await expect.poll(() => overlap(call, menu)).toBe(false);
  await page.getByRole('link', { name: 'Volver a los pedidos' }).click();
  await expect(ticketOf(page, order)).toBeVisible();
});

const SLOW = 'rgb(255, 217, 138)';
const LATE = 'rgb(191, 42, 30)';

const IMAGE = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"><rect/></svg>';

const ticketOf = (page: Page, { code }: Order) =>
  page.getByRole('article', { name: `Pedido ${code}` });

/** With every ticket complete, as the one of the kitchen. */
async function openKitchen(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Cocina' }).click();
  await expect(page.getByRole('button', { name: 'Cocina' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

async function overlap(one: Locator, other: Locator): Promise<boolean> {
  const [a, b] = await Promise.all([one.boundingBox(), other.boundingBox()]);
  if (!a || !b) {
    throw new Error('Una de las dos no se ve');
  }
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** A browser without speakers still plays each note: that is what is counted. */
async function countNotes(context: BrowserContext): Promise<void> {
  // So that `expectSilence` does not have to wait.
  await context.clock.install();
  await context.addInitScript(() => {
    const counted = window as unknown as { notes: number };
    counted.notes = 0;
    AudioContext.prototype.createOscillator = function (this: AudioContext) {
      counted.notes += 1;
      return new OscillatorNode(this);
    };
  });
}

/**
 * What a browser does with a page that nobody has touched. Here it has to be imitated: Playwright
 * reads the page as if a person were touching it, so sometimes the browser would let it sound.
 */
async function refuseSoundUntilClick(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let isTouched = false;
    window.addEventListener('click', () => (isTouched = true), { capture: true });
    window.AudioContext = class extends AudioContext {
      constructor() {
        super();
        if (!isTouched) {
          void super.suspend();
        }
      }

      override resume(): Promise<void> {
        return isTouched ? super.resume() : Promise.reject(new Error('Nadie ha tocado la página'));
      }
    };
  });
}

const notesOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { notes: number }).notes);

/** What it takes to ring again, and more. */
const REPEATED_MS = 5_000;

/** It rings, and again if nobody does anything. */
async function expectCalling(page: Page): Promise<void> {
  await page.clock.fastForward(REPEATED_MS);
  const before = await notesOf(page);
  await page.clock.fastForward(REPEATED_MS);
  await expect.poll(() => notesOf(page)).toBeGreaterThan(before);
}

async function expectSilence(page: Page): Promise<void> {
  const before = await notesOf(page);
  await page.clock.fastForward(REPEATED_MS);
  await page.clock.fastForward(REPEATED_MS);
  expect(await notesOf(page)).toBe(before);
}

async function botOf(db: TestDatabase, restaurantId: string): Promise<Bot> {
  const clock = new SystemClock();
  const alerts = new PostgresPanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, loggerTo([], clock));
  const content = await createMenu(db, restaurantId);
  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const create: Bot['create'] = async (changes, customer) => {
    const draft = await createDraft(db, restaurantId, { ...content, ...changes }, customer);
    const takenBy = { kind: 'bot', turn: newTurn() } as const;
    return inRestaurant(
      async (context) => (await orders.create(context, { ...draft, takenBy })).order,
    );
  };

  return {
    create,
    createLarge: () => create({ items: content.items.map((item) => ({ ...item, quantity: 20 })) }),
    modify: async ({ id: orderId, customerId }, changes) => {
      const change = { orderId, customerId, content: { ...content, ...changes }, turn: newTurn() };
      const { outcome } = await inRestaurant((context) => orders.modify(context, change));
      expect(outcome).toBe('modified');
    },
    cancel: async ({ id: orderId, customerId }) => {
      const by = { kind: 'customer', customerId } as const;
      const { outcome } = await inRestaurant((context) =>
        orders.transition(context, { orderId, by, to: 'cancelled' }),
      );
      expect(outcome).toBe('changed');
    },
    sendReceipt: async ({ id: orderId, conversationId }) => {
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
        // Not with `PostgresPayments`: Playwright cannot import its constructor.
        await context.tx.order.update({
          where: { id: orderId, restaurantId },
          data: { paymentStatus: 'receipt_received', receiptMessageId: id },
        });
        await alerts.publish(context, { kind: 'payment_receipt_received', orderId });
      });
    },
    messagesTo: async ({ conversationId }) => {
      const messages = await inRestaurant(({ tx }) =>
        tx.outboxMessage.findMany({ where: { restaurantId, conversationId } }),
      );
      return messages.map(({ text }) => text);
    },
  };
}
