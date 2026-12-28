import { randomUUID } from 'node:crypto';

import type { BrowserContext, Page } from '@playwright/test';

import type { EscalationReason } from '../../server/src/modules/escalation/escalation.js';
import type { FakeThreadMessage } from '../../server/src/modules/escalation/fake-conversations.js';
import { PostgresEscalation } from '../../server/src/modules/escalation/postgres-escalation.js';
import { PanelDestination } from '../../server/src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../server/src/modules/kitchen/postgres-kitchen.js';
import type { Order } from '../../server/src/modules/orders/orders.js';
import { PostgresOrders } from '../../server/src/modules/orders/postgres-orders.js';
import { PostgresOutbox } from '../../server/src/modules/outbox/postgres-outbox.js';
import { PostgresPanelAlerts } from '../../server/src/platform/alerts/postgres-panel-alerts.js';
import { SystemClock } from '../../server/src/platform/clock/clock.js';
import type { RestaurantContext } from '../../server/src/platform/database/database.js';
import { storeMessage } from '../../server/test/integration/escalation/thread-fixtures.js';
import {
  createDraft,
  createMenu,
  loggerTo,
} from '../../server/test/integration/orders/order-fixtures.js';
import type { TestDatabase } from '../../server/test/integration/support/test-database.js';
import { newTurn } from '../../server/test/support/contracts/orders-harness.js';
import { expect, signIn, test as base } from './support/panel-test.js';

interface Customer {
  name: string;
  customerId: string;
  conversationId: string;
}

/** What the customers and the bot do, in the same database as the `api`. */
interface Chats {
  open: (name: string) => Promise<Customer>;
  /** It arrives with its alert, as from the webhook. Returns its id. */
  receive: (customer: Customer, message: Partial<FakeThreadMessage>) => Promise<string>;
  /** Without an alert, like everything that we send. */
  store: (customer: Customer, message: FakeThreadMessage) => Promise<string>;
  escalate: (customer: Customer, reason: EscalationReason) => Promise<void>;
  /** Meta refuses the last message that was sent to them. */
  fail: (customer: Customer) => Promise<void>;
  order: (customer: Customer) => Promise<Order>;
  /** What is waiting to be sent to them. */
  queued: (customer: Customer) => Promise<string[]>;
  /** Who attends them, as it is stored. */
  modeOf: (customer: Customer) => Promise<{ mode: string; isTurnPending: boolean }>;
}

const test = base.extend<{ chats: Chats }>({
  chats: async ({ db, restaurant: { restaurantId } }, use) => {
    await use(chatsOf(db, restaurantId));
  },
  page: async ({ page }, use) => {
    await countNotes(page.context());
    await use(page);
  },
});

test('F-11: it arrives live with its reason, sounds once, and is answered and given back', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await signIn(page, staff);
  await openScreen(page);
  await expect(page.getByText('Ninguna necesita a una persona')).toBeVisible();
  expect(await notesOf(page)).toBe(0);

  await chats.receive(maria, { text: 'Quiero hablar con alguien' });
  await chats.store(maria, { author: 'bot', text: 'Ya te paso con una persona' });
  await chats.escalate(maria, 'customer_request');

  const item = page.getByRole('region', { name: 'Por atender' }).getByRole('link');
  await expect(item).toContainText('María');
  await expect(item).toContainText('Pidió hablar con una persona');
  await expect.poll(() => notesOf(page)).toBeGreaterThan(0);
  await expectSilence(page);

  await item.click();
  await expect(messagesOf(page)).toContainText('Quiero hablar con alguien');
  await expect(messagesOf(page)).toContainText('Ya te paso con una persona');
  await expect(page.getByLabel('Mensaje para el cliente')).toHaveCount(0);

  await page.getByRole('button', { name: 'Tomar la conversación' }).click();
  await expect(page.getByRole('region', { name: 'Con una persona' })).toContainText('La tienes tú');
  await write(page, 'Hola, soy Ana. ¿En qué te ayudo?');

  await expect(messageOf(page, 'Hola, soy Ana')).toContainText(staff.name);
  await expect(messageOf(page, 'Hola, soy Ana')).toContainText('Enviando…');
  await expect(page.getByLabel('Mensaje para el cliente')).toHaveValue('');
  expect(await chats.queued(maria)).toEqual(['Hola, soy Ana. ¿En qué te ayudo?']);
  expect(await chats.modeOf(maria)).toEqual({ mode: 'human', isTurnPending: false });

  await page.getByRole('button', { name: 'Devolver al bot' }).click();
  await expect(page.getByText('La atiende el bot')).toBeVisible();
  await expect(page.getByText('Ninguna necesita a una persona')).toBeVisible();
  expect(await chats.modeOf(maria)).toEqual({ mode: 'bot', isTurnPending: true });
});

test('F-24: the chat of an order opens from it, and what the customer writes appears', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { text: 'Dos hamburguesas' });
  const order = await chats.order(maria);
  await signIn(page, staff);
  await page
    .getByRole('article', { name: `Pedido ${order.code}` })
    .getByRole('link', { name: order.code })
    .click();

  await page.getByRole('link', { name: 'Abrir el chat' }).click();

  await expect(page.getByRole('heading', { name: 'María' })).toBeVisible();
  await expect(page.getByText('La atiende el bot')).toBeVisible();
  await expect(messagesOf(page)).toContainText('Dos hamburguesas');

  await chats.receive(maria, { text: '¿Ya salió?' });
  await expect(messagesOf(page)).toContainText('¿Ya salió?');

  await page.getByRole('link', { name: `Pedido ${order.code} · Confirmado` }).click();
  await expect(page.getByRole('heading', { name: `Pedido ${order.code}` })).toBeVisible();
});

test('T-38: a message whose answer was lost goes out once when it is sent again', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { text: 'Hola' });
  await signIn(page, staff);
  await openChat(page, maria);
  await page.getByRole('button', { name: 'Tomar la conversación' }).click();
  const isWrite = `**/api/panel/conversations/${maria.conversationId}/messages`;
  await page.route(isWrite, async (route) => {
    // It arrived, and the Wi-Fi died before the answer.
    await route.fetch();
    await route.abort();
  });

  await write(page, 'Ya sale tu pedido');

  await expect(page.getByText('un mensaje no sale dos veces')).toBeVisible();
  await expect(page.getByLabel('Mensaje para el cliente')).toHaveValue('Ya sale tu pedido');
  await page.unroute(isWrite);
  await page.getByRole('button', { name: 'Enviar' }).click();

  await expect(page.getByLabel('Mensaje para el cliente')).toHaveValue('');
  await expect(messageOf(page, 'Ya sale tu pedido')).toHaveCount(1);
  expect(await chats.queued(maria)).toEqual(['Ya sale tu pedido']);

  // The same words on purpose are another message.
  await write(page, 'Ya sale tu pedido');
  await expect(messageOf(page, 'Ya sale tu pedido')).toHaveCount(2);
});

test('T-31: what the customer wrote is shown as text', async ({ page, staff, chats }) => {
  const attack = '<img src=x onerror="document.title=\'robado\'">';
  const mallory = await chats.open(attack);
  await chats.receive(mallory, { text: attack });
  await chats.receive(mallory, { kind: 'audio', text: attack });
  await chats.escalate(mallory, 'stalled');
  await signIn(page, staff);
  await openScreen(page);

  const item = page.getByRole('region', { name: 'Por atender' }).getByRole('link');
  await expect(item).toContainText(attack);
  await item.click();

  await expect(page.getByRole('heading', { name: attack })).toBeVisible();
  await expect(messageOf(page, attack)).toHaveCount(2);
  await expect(page.locator('img')).toHaveCount(0);
  await expect(page).toHaveTitle('Closy Delivery');
});

test('F-24: who was late learns who has it, and nobody writes over them', async ({
  page,
  browser,
  baseURL,
  restaurant,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { text: 'Hola' });
  await signIn(page, staff);
  await openChat(page, maria);
  const lateContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const latePage = await lateContext.newPage();
  await signIn(latePage, await restaurant.addStaff('Beto Encargado'));
  await openChat(latePage, maria);
  const take = (tablet: Page) => tablet.getByRole('button', { name: 'Tomar la conversación' });
  await expect(take(latePage)).toBeVisible();
  // It does not hear about the change before touching the same button.
  const reads = `**/api/panel/conversations/${maria.conversationId}`;
  await latePage.route(reads, (route) => route.abort());

  await take(page).click();
  await expect(page.getByLabel('Mensaje para el cliente')).toBeVisible();
  await take(latePage).click();

  await expect(latePage.getByText(`No se hizo: la tiene ${staff.name}`)).toBeVisible();
  await latePage.unroute(reads);
  await expect(
    latePage.getByRole('article', { name: 'Chat' }).getByText(`La tiene ${staff.name}`, {
      exact: true,
    }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(latePage.getByLabel('Mensaje para el cliente')).toHaveCount(0);

  // What one writes appears in the other, without any alert.
  await write(page, 'Hola, soy Ana');
  await expect(messagesOf(latePage)).toContainText('Hola, soy Ana', { timeout: 10_000 });
  await lateContext.close();
});

test('F-19: a message that did not arrive calls each time, until another one goes out', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.store(maria, { author: 'bot', text: 'Tu pedido va en camino' });
  await signIn(page, staff);
  await expect(page.getByText('No hay pedidos en curso')).toBeVisible();

  await chats.fail(maria);

  const call = page.getByRole('link', { name: 'Hay 1 conversación por atender' });
  await expect(call).toBeVisible();
  await expect.poll(() => notesOf(page)).toBeGreaterThan(0);
  await expectSilence(page);
  await call.click();
  await expect(page.getByRole('region', { name: 'Por atender' })).toContainText(
    'No le llegó el último mensaje',
  );
  const before = await notesOf(page);

  await chats.store(maria, { author: 'bot', text: 'Tu pedido llegó' });
  await chats.fail(maria);

  await expect.poll(() => notesOf(page)).toBeGreaterThan(before);
  await page.getByRole('region', { name: 'Por atender' }).getByRole('link').click();
  await expect(page.getByText('El último mensaje no le llegó, y no lo sabe')).toBeVisible();
  await expect(page.getByRole('link', { name: /^Llamar al \+57/ })).toBeVisible();
  await expect(messageOf(page, 'Tu pedido llegó')).toContainText('No le llegó');

  await chats.store(maria, { author: 'bot', text: 'Hola otra vez', delivery: 'delivered' });
  await expect(page.getByText('El último mensaje no le llegó, y no lo sabe')).toHaveCount(0, {
    timeout: 10_000,
  });
});

test('one that waits is announced on every screen until somebody takes it', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await signIn(page, staff);

  await chats.escalate(maria, 'sensitive_topic');

  const call = page.getByRole('link', { name: 'Hay 1 conversación por atender' });
  await call.click();
  await expect(call).toHaveCount(0);
  await page.getByRole('link', { name: 'Pedidos' }).click();
  await expect(call).toBeVisible();
  await expect(page.getByRole('link', { name: 'Conversaciones', exact: true })).toContainText('1');

  await openChat(page, maria);
  await page.getByRole('button', { name: 'Tomar la conversación' }).click();
  await expect(page.getByLabel('Mensaje para el cliente')).toBeVisible();
  await page.getByRole('link', { name: 'Pedidos' }).click();
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  await expect(call).toHaveCount(0);
});

test('what was being written is still there after looking at an order', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { text: 'Hola' });
  await signIn(page, staff);
  await openChat(page, maria);
  await page.getByRole('button', { name: 'Tomar la conversación' }).click();
  await page.getByLabel('Mensaje para el cliente').fill('Te cuento que');

  await page.getByRole('link', { name: 'Pedidos' }).click();
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  await openChat(page, maria);

  await expect(page.getByLabel('Mensaje para el cliente')).toHaveValue('Te cuento que');
});

test('F-24: the whole thread can be read, and new messages leave no hole in it', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  const written = Array.from({ length: 60 }, (_, index) => `Mensaje ${(index + 1).toString()}.`);
  for (const text of written) {
    await chats.store(maria, { author: 'customer', text });
  }
  await signIn(page, staff);
  await openChat(page, maria);
  const texts = () => messagesOf(page).locator('[data-slot=message-text]').allTextContents();
  await expect.poll(texts).toEqual(written.slice(10));
  await expect(messageOf(page, 'Mensaje 60.')).toBeInViewport();

  await page.getByRole('button', { name: 'Ver mensajes anteriores' }).click();
  await expect.poll(texts).toEqual(written);
  await expect(page.getByRole('button', { name: 'Ver mensajes anteriores' })).toHaveCount(0);

  await chats.receive(maria, { text: 'Mensaje 61.' });
  await expect.poll(texts).toEqual([...written, 'Mensaje 61.']);
});

test('D-97: a photo is shown, and a voice note is heard, with a link of that moment', async ({
  page,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { kind: 'image', hasFile: true });
  await chats.receive(maria, { kind: 'image' });
  const audioId = await chats.receive(maria, { kind: 'audio', text: 'Dos perros', hasFile: true });
  let hasImage = false;
  await page.route('https://bucket.test/**', (route) =>
    hasImage && !route.request().url().includes(audioId)
      ? route.fulfill({ contentType: 'image/svg+xml', body: IMAGE })
      : route.abort(),
  );
  await signIn(page, staff);
  await openChat(page, maria);

  await expect(page.getByText('No se pudo abrir')).toBeVisible();
  hasImage = true;
  await page.getByRole('button', { name: 'Intentar otra vez' }).click();
  await expect(page.getByAltText('Foto que envió el cliente')).toBeVisible();
  await expect(page.getByText('No se guardó: el panel no puede mostrarla')).toBeVisible();

  await expect(messageOf(page, 'Dos perros')).toContainText('Nota de voz');
  const link = page.waitForRequest((request) => request.url().includes(`${audioId}.jpg`));
  await page.getByRole('button', { name: 'Oír la nota de voz' }).click();
  await link;
});

test('P-12: it says that a text no longer arrives, before writing it', async ({
  page,
  db,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { text: 'Hola' });
  await signIn(page, staff);
  await openChat(page, maria);
  await page.getByRole('button', { name: 'Tomar la conversación' }).click();
  await expect(page.getByLabel('Mensaje para el cliente')).toBeVisible();
  const warning = page.getByText('Pasaron más de 24 horas desde su último mensaje');
  await expect(warning).toHaveCount(0);

  await db.owner.query(
    `UPDATE conversations SET last_customer_message_at = now() - interval '25 hours' WHERE id = $1`,
    [maria.conversationId],
  );

  await page.clock.fastForward(REPEATED_MS);
  await expect(warning).toBeVisible();
});

test('a closed one can only be read, and one that does not exist says so', async ({
  page,
  db,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await chats.receive(maria, { text: 'Hola' });
  await db.owner.query('UPDATE conversations SET closed_at = now() WHERE id = $1', [
    maria.conversationId,
  ]);
  await signIn(page, staff);

  await openChat(page, maria);
  await expect(messagesOf(page)).toContainText('Hola');
  await expect(page.getByText('Esta conversación ya se cerró')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tomar la conversación' })).toHaveCount(0);

  await page.goto(`/#/conversaciones/${randomUUID()}`);
  await expect(page.getByText('Esa conversación no existe')).toBeVisible();
});

test('on a phone there is only the list or the chat, and the button to send is at hand', async ({
  page,
  staff,
  chats,
}) => {
  const [maria, pedro] = [await chats.open('María'), await chats.open('Pedro')];
  await chats.receive(maria, { text: 'Hola' });
  await chats.escalate(maria, 'customer_request');
  await chats.escalate(pedro, 'customer_request');
  await signIn(page, staff);
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page);

  await page.getByRole('link', { name: /María/ }).click();
  await expect(page.getByRole('region', { name: 'Por atender' })).toBeHidden();
  await page.getByRole('button', { name: 'Tomar la conversación' }).click();
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeInViewport({ ratio: 1 });

  // The widest screen with one thing at a time, and the narrowest one with both.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.getByRole('region', { name: 'Por atender' })).toBeHidden();
  await expect(page.getByRole('link', { name: /^Volver a la lista/ })).toBeVisible();
  await page.setViewportSize({ width: 1025, height: 768 });
  await expect(page.getByRole('region', { name: 'Por atender' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Volver a la lista/ })).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });

  await page.getByRole('link', { name: 'Volver a la lista (1 por atender)' }).click();
  await expect(page.getByRole('region', { name: 'Por atender' })).toContainText('Pedro');
});

test('T-30: one whose alert was lost appears when the panel reconnects', async ({
  page,
  api,
  staff,
  chats,
}) => {
  const maria = await chats.open('María');
  await signIn(page, staff);
  await openScreen(page);
  await expect(page.getByText('Ninguna necesita a una persona')).toBeVisible();

  await api.stop();
  await chats.escalate(maria, 'system_failure');
  await api.start();

  await expect(page.getByRole('region', { name: 'Por atender' })).toContainText(
    'El bot tuvo una falla',
    { timeout: 15_000 },
  );
  await expect.poll(() => notesOf(page)).toBeGreaterThan(0);
});

const IMAGE = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"><rect/></svg>';

const openScreen = (page: Page) =>
  page.getByRole('link', { name: 'Conversaciones', exact: true }).click();

const openChat = async (page: Page, { conversationId }: Customer) => {
  await page.goto(`/#/conversaciones/${conversationId}`);
};

const messagesOf = (page: Page) => page.getByRole('log', { name: 'Mensajes' });
const messageOf = (page: Page, text: string) =>
  messagesOf(page).locator('[data-slot=message]').filter({ hasText: text });

async function write(page: Page, text: string): Promise<void> {
  await page.getByLabel('Mensaje para el cliente').fill(text);
  await page.getByRole('button', { name: 'Enviar' }).click();
}

/** A browser without speakers still plays each note: that is what is counted. */
async function countNotes(context: BrowserContext): Promise<void> {
  // So that nobody has to wait for what repeats.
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

const notesOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { notes: number }).notes);

/** What it takes to read an open chat again, or a ticket to call again. */
const REPEATED_MS = 5_000;

async function expectSilence(page: Page): Promise<void> {
  const before = await notesOf(page);
  await page.clock.fastForward(REPEATED_MS);
  await page.clock.fastForward(REPEATED_MS);
  expect(await notesOf(page)).toBe(before);
}

function chatsOf(db: TestDatabase, restaurantId: string): Chats {
  const clock = new SystemClock();
  const alerts = new PostgresPanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const logger = loggerTo([], clock);
  const escalation = new PostgresEscalation(outbox, alerts, clock, logger);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
  let phone = 573_300_000_000;
  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  return {
    open: (name) =>
      inRestaurant(async ({ tx }) => {
        phone += 1;
        const { id: customerId } = await tx.customer.create({
          data: { restaurantId, name, phone: phone.toString() },
        });
        const { id: conversationId } = await tx.conversation.create({
          data: { restaurantId, customerId },
        });
        return { name, customerId, conversationId };
      }),
    receive: ({ conversationId }, message) =>
      inRestaurant(async (context) => {
        const id = await storeMessage(context, conversationId, { author: 'customer', ...message });
        await alerts.publish(context, { kind: 'customer_message_received', conversationId });
        return id;
      }),
    store: ({ conversationId }, message) =>
      inRestaurant((context) => storeMessage(context, conversationId, message)),
    escalate: async ({ conversationId }, reason) => {
      await inRestaurant((context) =>
        escalation.escalate(context, { conversationId, reason, notice: null }),
      );
    },
    fail: ({ conversationId }) =>
      inRestaurant(async (context) => {
        const last = await context.tx.outboxMessage.findFirstOrThrow({
          where: { restaurantId, conversationId },
          orderBy: { sequence: 'desc' },
        });
        await outbox.recordDeliveryStatus(context, {
          whatsappMessageId: last.whatsappMessageId ?? '',
          status: 'failed',
          errorCode: '131026',
        });
      }),
    order: async (customer) => {
      const content = await createMenu(db, restaurantId);
      const draft = await createDraft(db, restaurantId, content, customer);
      const takenBy = { kind: 'bot', turn: newTurn() } as const;
      return inRestaurant(
        async (context) => (await orders.create(context, { ...draft, takenBy })).order,
      );
    },
    queued: async ({ conversationId }) => {
      const messages = await inRestaurant(({ tx }) =>
        tx.outboxMessage.findMany({
          where: { restaurantId, conversationId, status: 'pending' },
          orderBy: { sequence: 'asc' },
        }),
      );
      return messages.map(({ text }) => text);
    },
    modeOf: ({ conversationId }) =>
      inRestaurant(async ({ tx }) => {
        const { mode, turnPendingSince } = await tx.conversation.findFirstOrThrow({
          where: { restaurantId, id: conversationId },
        });
        return { mode, isTurnPending: turnPendingSince !== null };
      }),
  };
}
