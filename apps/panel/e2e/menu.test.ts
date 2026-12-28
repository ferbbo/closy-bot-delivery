import { PostgresCatalog } from '../../server/src/modules/catalog/postgres-catalog.js';
import { SystemClock } from '../../server/src/platform/clock/clock.js';
import { loadCatalog } from '../../server/test/integration/support/catalog.js';
import {
  type ExampleCatalog,
  exampleCatalog,
} from '../../server/test/support/contracts/example-catalog.js';
import { expect, signIn, test as base } from './support/panel-test.js';

const test = base.extend<{
  menu: ExampleCatalog['id'];
  /** What the bot offers right now. */
  offered: () => Promise<string[]>;
}>({
  menu: async ({ db, restaurant: { restaurantId } }, use) => {
    const { id, data } = exampleCatalog();
    await loadCatalog(db, restaurantId, data);
    await use(id);
  },
  offered: async ({ db, restaurant: { restaurantId } }, use) => {
    const catalog = new PostgresCatalog(new SystemClock());
    await use(async () => {
      const products = await db.database.withRestaurant(restaurantId, (context) =>
        catalog.getMenu(context),
      );
      return products.map(({ name }) => name);
    });
  },
  page: async ({ page, staff, menu }, use) => {
    expect(menu.fries).toBeTruthy();
    // So that nobody waits for the next reading.
    await page.clock.install();
    await signIn(page, staff);
    await page.getByRole('link', { name: 'Menú' }).click();
    await expect(page.getByRole('heading', { name: 'Menú' })).toBeVisible();
    await use(page);
  },
});

test('F-12: a dish is marked sold out, the bot stops offering it, and it comes back', async ({
  page,
  offered,
}) => {
  const fries = page.getByRole('article', { name: 'Papas a la francesa' });
  await expect(page.getByRole('region')).toHaveCount(3);
  await expect(fries).toContainText('$8.000');
  await expect(page.getByRole('article', { name: 'Gaseosa' })).toContainText('Agotado');

  await fries.getByRole('button', { name: 'Marcar agotado' }).click();

  await expect(fries).toContainText('Agotado');
  expect(await offered()).toEqual(['Hamburguesa clásica']);

  await fries.getByRole('button', { name: 'Volver a ofrecer' }).click();

  await expect(fries.getByRole('button', { name: 'Marcar agotado' })).toBeVisible();
  await expect(fries).not.toContainText('Agotado ·');
  expect(await offered()).toEqual(['Papas a la francesa', 'Hamburguesa clásica']);
});

test('F-12: an option too, and the dish says when the bot can no longer offer it', async ({
  page,
  offered,
}) => {
  const burger = page.getByRole('article', { name: 'Hamburguesa clásica' });
  await burger.getByText('Opciones y adiciones (3)').click();

  await burger.getByRole('button', { name: 'Marcar agotado: Término medio' }).click();
  await expect(burger).toContainText('1 agotada');
  await expect(burger).not.toContainText('El bot no lo ofrece');

  await burger.getByRole('button', { name: 'Marcar agotado: Bien asada' }).click();

  await expect(burger).toContainText('2 agotadas');
  await expect(burger).toContainText('El bot no lo ofrece');
  expect(await offered()).toEqual(['Papas a la francesa']);
});

test('what another tablet marks appears without touching anything', async ({ page, db, menu }) => {
  const fries = page.getByRole('article', { name: 'Papas a la francesa' });
  await expect(fries.getByRole('button', { name: 'Marcar agotado' })).toBeVisible();

  await db.owner.query('UPDATE products SET available = false WHERE id = $1', [menu.fries]);

  await page.clock.fastForward(15_000);
  await expect(fries).toContainText('Agotado');
});

test('a change that fails says so, and the dish stays as it was', async ({ page, offered }) => {
  const fries = page.getByRole('article', { name: 'Papas a la francesa' });
  await page.route('**/api/panel/menu/products/**', (route) => route.abort());

  await fries.getByRole('button', { name: 'Marcar agotado' }).click();

  await expect(fries.getByRole('alert')).toContainText('No se pudo cambiar');
  await expect(fries.getByRole('button', { name: 'Marcar agotado' })).toBeEnabled();
  expect(await offered()).toContain('Papas a la francesa');

  await page.unroute('**/api/panel/menu/products/**');
  await fries.getByRole('button', { name: 'Marcar agotado' }).click();
  await expect(fries).toContainText('Agotado');
  await expect(fries.getByRole('alert')).toHaveCount(0);
});
