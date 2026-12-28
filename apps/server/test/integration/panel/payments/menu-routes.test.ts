import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { Catalog } from '../../../../src/modules/catalog/catalog.js';
import { PostgresCatalog } from '../../../../src/modules/catalog/postgres-catalog.js';
import type { StaffSession } from '../../../../src/panel/access/panel-access.js';
import type { MenuProductView } from '../../../../src/panel/payments/api.js';
import { MenuController } from '../../../../src/panel/payments/menu.controller.js';
import { FakeClock } from '../../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../../src/platform/database/database.js';
import { AppLogger } from '../../../../src/platform/logging/app-logger.js';
import { type ExampleCatalog, exampleCatalog } from '../../../support/contracts/example-catalog.js';
import { type PanelApp, startPanelApp } from '../../../support/panel/panel-app.js';
import { recordingLogger } from '../../../support/recording-logger.js';
import { loadCatalog } from '../../support/catalog.js';
import { createRestaurant } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

describe('routes of the menu', () => {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const catalog = new PostgresCatalog(clock);
  const { logger, records } = recordingLogger();
  let db: TestDatabase;
  let app: PanelApp;
  let restaurantId: string;
  let id: ExampleCatalog['id'];
  let ana: StaffSession;

  beforeAll(async () => {
    db = await createTestDatabase();
    app = await startPanelApp({
      controllers: [MenuController],
      providers: [
        { provide: Catalog, useValue: catalog },
        { provide: AppLogger, useValue: logger },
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
    const restaurant = await createRestaurant(db.owner);
    restaurantId = restaurant.restaurantId;
    ana = app.access.add({ restaurantId, staffUserId: restaurant.staffUserId });
    const example = exampleCatalog();
    id = example.id;
    await loadCatalog(db, restaurantId, example.data);
    records.length = 0;
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const read = async (as = ana) => (await app.request('menu', { as })).body as MenuProductView[];
  const readOne = async (productId: string) =>
    (await read()).find((product) => product.id === productId);
  const put = (path: string, body: unknown, as = ana) =>
    app.request(`menu/${path}`, { as, method: 'PUT', body });

  it('F-12 brings every dish with its options, also what is sold out', async () => {
    const menu = await read();

    expect(menu.map(({ name, available }) => [name, available])).toEqual([
      ['Papas a la francesa', true],
      ['Gaseosa', false],
      ['Hamburguesa clásica', true],
    ]);
    expect(menu[2]).toEqual({
      id: id.burger,
      name: 'Hamburguesa clásica',
      category: 'Hamburguesas',
      price: 22_000,
      available: true,
      isOffered: true,
      modifierGroups: [
        {
          id: id.doneness,
          name: 'Término',
          modifiers: [
            { id: id.wellDone, name: 'Bien asada', additionalPrice: 0, available: true },
            { id: id.medium, name: 'Término medio', additionalPrice: 0, available: true },
          ],
        },
        {
          id: id.extras,
          name: 'Adiciones',
          modifiers: [{ id: id.bacon, name: 'Tocineta', additionalPrice: 4_000, available: true }],
        },
      ],
    });
  });

  it('T-13 F-12 a sold out dish leaves the menu of the bot at once, and comes back', async () => {
    const offered = async () => (await inRestaurant((context) => catalog.getMenu(context))).length;
    expect(await offered()).toBe(2);

    expect((await put(`products/${id.fries}`, { available: false })).status).toBe(204);
    expect(await readOne(id.fries)).toMatchObject({ available: false, isOffered: false });
    expect(await offered()).toBe(1);
    expect(await inRestaurant((context) => catalog.searchMenu(context, 'papas'))).toEqual({
      products: [],
      soldOut: ['Papas a la francesa'],
    });

    expect((await put(`products/${id.fries}`, { available: true })).status).toBe(204);
    expect(await readOne(id.fries)).toMatchObject({ available: true, isOffered: true });
    expect(await offered()).toBe(2);
  });

  it('two tablets that mark the same do not undo each other', async () => {
    const answers = await Promise.all([
      put(`products/${id.fries}`, { available: false }),
      put(`products/${id.fries}`, { available: false }),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([204, 204]);
    expect(await readOne(id.fries)).toMatchObject({ available: false });
  });

  it('F-12 marks an addition without touching its dish', async () => {
    await put(`modifiers/${id.bacon}`, { available: false });

    const burger = await readOne(id.burger);
    expect(burger).toMatchObject({ available: true, isOffered: true });
    expect(burger?.modifierGroups[1]?.modifiers).toMatchObject([{ available: false }]);
  });

  it('says when a dish that is not sold out cannot be ordered', async () => {
    await put(`modifiers/${id.medium}`, { available: false });
    await put(`modifiers/${id.wellDone}`, { available: false });

    expect(await readOne(id.burger)).toMatchObject({ available: true, isOffered: false });
  });

  it('F-13 leaves in the log who changed it', async () => {
    await put(`products/${id.fries}`, { available: false });
    await put(`modifiers/${id.bacon}`, { available: true });

    const by = { restaurant_id: restaurantId, staff_user_id: ana.staffUserId };
    expect(records).toMatchObject([
      { level: 'info', ...by, status: 'sold_out' },
      { level: 'info', ...by, status: 'available' },
    ]);
  });

  it('refuses what does not say how it ends, and what is not in the menu', async () => {
    for (const path of [`products/${id.fries}`, `modifiers/${id.bacon}`]) {
      for (const body of [{}, { available: 'false' }]) {
        expect(await put(path, body)).toMatchObject({
          status: 400,
          body: { code: 'invalid_request', fields: ['available'] },
        });
      }
    }
    for (const kind of ['products', 'modifiers']) {
      expect((await put(`${kind}/no-es-un-id`, { available: false })).status).toBe(400);
      expect((await put(`${kind}/${randomUUID()}`, { available: false })).status).toBe(404);
    }
    expect(records).toEqual([]);
  });

  it('T-34 another restaurant does not see nor change anything', async () => {
    const other = await createRestaurant(db.owner);
    const stranger = app.access.add({
      restaurantId: other.restaurantId,
      staffUserId: other.staffUserId,
    });

    expect(await read(stranger)).toEqual([]);
    expect((await put(`products/${id.fries}`, { available: false }, stranger)).status).toBe(404);
    expect((await put(`modifiers/${id.bacon}`, { available: false }, stranger)).status).toBe(404);
    expect(await readOne(id.fries)).toMatchObject({ available: true });
  });
});
