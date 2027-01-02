import { randomUUID } from 'node:crypto';

import type { Page } from '@playwright/test';

import { AdminAccounts } from '../../server/src/admin/access/admin-accounts.js';
import type { OrderStatus } from '../../server/src/platform/database/generated/enums.js';
import {
  createConversation,
  createRestaurant,
} from '../../server/test/integration/support/fixtures.js';
import type { TestDatabase } from '../../server/test/integration/support/test-database.js';
import { expect, sendSignIn, test } from './support/panel-test.js';

/** No other test writes in this month, so its totals are only the ones of here. */
const MONTH = new Date('2026-11-15T15:00:00Z');

async function newAdmin(db: TestDatabase): Promise<{ username: string; password: string }> {
  const accounts = new AdminAccounts(db.ownerUrl);
  try {
    const username = `proveedor-${randomUUID().slice(0, 8)}`;
    const created = await accounts.create(username, 'Proveedor de prueba');
    return { username, password: ('password' in created && created.password) || '' };
  } finally {
    await accounts.close();
  }
}

async function enter(page: Page, db: TestDatabase): Promise<void> {
  await page.goto('/admin');
  await sendSignIn(page, await newAdmin(db));
  await page.getByRole('heading', { name: 'Negocios' }).waitFor();
}

/** A restaurant with these orders of the agent, and what they used. */
async function newBusiness(db: TestDatabase, name: string, statuses: OrderStatus[]) {
  const { restaurantId } = await createRestaurant(db.owner);
  await db.owner.query('UPDATE restaurants SET name = $2 WHERE id = $1', [restaurantId, name]);
  await db.database.withRestaurant(restaurantId, async (context) => {
    const { tx } = context;
    const { customerId, conversationId } = await createConversation(context);
    const inConversation = { restaurantId, conversationId, createdAt: MONTH };
    const zone = await tx.deliveryZone.create({
      data: { restaurantId, name: 'Centro', fee: 5_000 },
    });
    await tx.message.create({
      data: {
        ...{ ...inConversation, author: 'customer', kind: 'text' },
        whatsappMessageId: randomUUID(),
      },
    });
    await tx.usageEntry.create({
      data: { ...inConversation, inputTokens: 12_000, outputTokens: 500 },
    });
    await tx.usageEntry.create({ data: { ...inConversation, audioSeconds: 90 } });
    for (const status of statuses) {
      const cart = await tx.cart.create({ data: { ...inConversation, closedAt: MONTH } });
      await tx.order.create({
        data: {
          ...{ ...inConversation, customerId, cartId: cart.id, deliveryZoneId: zone.id },
          ...{ code: randomUUID(), status, takenBy: 'bot', paymentMethod: 'cash' },
          ...{ address: 'Calle 1 # 2-3', subtotal: 20_000, deliveryFee: 5_000, total: 25_000 },
        },
      });
    }
  });
}

test('F-29: whoever operates the service sees the orders and the usage of each business', async ({
  page,
  db,
}) => {
  await newBusiness(db, 'Arepas La 80', ['delivered', 'confirmed', 'cancelled']);
  await newBusiness(db, 'Burger Norte', ['delivered']);
  await enter(page, db);
  await expect(page.getByRole('button', { name: 'Mes siguiente' })).toBeDisabled();

  const month = page.getByRole('group', { name: 'Mes' });
  while (!(await month.getByText('noviembre de 2026', { exact: true }).isVisible())) {
    await page.getByRole('button', { name: 'Mes anterior' }).click();
  }

  const orders = page.getByRole('table', { name: 'Pedidos' });
  await expect(orders.getByRole('row', { name: /^Arepas La 80/ })).toHaveText(
    'Arepas La 8020110' + '10$50.000$25.000',
  );
  await expect(orders.getByRole('row', { name: /^Total/ })).toHaveText(
    'Total30120' + '10$75.000$25.000',
  );
  const usage = page.getByRole('table', { name: 'Consumo' });
  await expect(usage.getByRole('row', { name: /^Burger Norte/ })).toHaveText(
    'Burger Norte10' + '0012.00050012.5001,5 min',
  );
  await expect(page.getByText('Pedidos gestionados por el agente').locator('..')).toContainText(
    '3',
  );
});

test('F-29: whoever works in a restaurant does not get into the administration', async ({
  page,
  staff,
}) => {
  await page.goto('/admin');
  await sendSignIn(page, staff);

  await expect(page.getByRole('alert')).toContainText('no coinciden');
  await expect(page.getByRole('heading', { name: 'Negocios' })).toHaveCount(0);
});

test('F-29: the session survives a reload, and ends when they leave', async ({
  page,
  context,
  db,
}) => {
  await enter(page, db);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Negocios' })).toBeVisible();
  // It is worth nothing in the panel.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Entra al panel' })).toBeVisible();

  await page.goto('/admin');
  await page.getByRole('button', { name: 'Salir' }).click();

  await expect(page.getByRole('heading', { name: 'Entra a la administración' })).toBeVisible();
  expect(await context.cookies()).toEqual([]);
});

test('F-29: numbers that could not be read are never shown as zeros', async ({ page, db }) => {
  await enter(page, db);
  await page.route('**/api/admin/businesses*', (route) => route.abort());
  await page.getByRole('button', { name: 'Mes anterior' }).click();
  await expect(page.getByRole('alert')).toContainText('No se pudieron leer las cifras');
  await expect(page.getByRole('table')).toHaveCount(0);

  await page.unroute('**/api/admin/businesses*');
  await page.getByRole('button', { name: 'Intentar otra vez' }).click();

  await expect(page.getByRole('table')).toHaveCount(2);
});

test('F-29: on a phone only the tables scroll sideways', async ({ page, db }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newBusiness(db, 'Un negocio con un nombre bastante largo', ['delivered']);
  await enter(page, db);
  await expect(page.getByRole('table')).toHaveCount(2);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
