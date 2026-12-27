import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { Catalog } from '../../../src/modules/catalog/catalog.js';
import { CatalogModule } from '../../../src/modules/catalog/catalog.module.js';
import type { CatalogData } from '../../../src/modules/catalog/fake-catalog.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { Clock, SystemClock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { describeCatalogContract } from '../../support/contracts/catalog-contract.js';
import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

/** The menu and the zones as the application; the hours, as the owner, who is the one that may. */
async function load(db: TestDatabase, restaurantId: string, data: CatalogData): Promise<void> {
  await db.database.withRestaurant(restaurantId, async ({ tx }) => {
    for (const { modifierGroups, ...product } of data.products) {
      await tx.product.create({ data: { restaurantId, ...product } });
      for (const { modifiers, ...group } of modifierGroups) {
        await tx.modifierGroup.create({ data: { restaurantId, productId: product.id, ...group } });
        await tx.modifier.createMany({
          data: modifiers.map((row) => ({ restaurantId, modifierGroupId: group.id, ...row })),
        });
      }
    }
    await tx.deliveryZone.createMany({ data: data.zones.map((row) => ({ restaurantId, ...row })) });
  });
  await setOpeningHours(db, restaurantId, data.openingHours);
}

async function setOpeningHours(db: TestDatabase, restaurantId: string, hours: unknown) {
  await db.owner.query('UPDATE restaurants SET opening_hours = $2 WHERE id = $1', [
    restaurantId,
    JSON.stringify(hours),
  ]);
}

describeCatalogContract('PostgresCatalog', async () => {
  const db = await createTestDatabase();
  return {
    catalog: new PostgresCatalog(new SystemClock()),
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    load: (restaurantId, data) => load(db, restaurantId, data),
    close: () => db.drop(),
  };
});

describe('PostgresCatalog', () => {
  const clock = new FakeClock('2026-12-05T04:30:00Z');
  const catalog = new PostgresCatalog(clock);
  let db: TestDatabase;
  let restaurantId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    ({ restaurantId } = await createRestaurant(db.owner));
  });

  const openingHours = () =>
    db.database.withRestaurant(restaurantId, (context) => catalog.getOpeningHours(context));

  it('is what the processes receive when they ask for the catalog', async () => {
    const module = await Test.createTestingModule({ imports: [CatalogModule] })
      .useMocker((token) => (token === Clock ? clock : undefined))
      .compile();

    expect(module.get(Catalog)).toBeInstanceOf(PostgresCatalog);
  });

  it('lists the menu by category and name, and the mandatory groups first', async () => {
    const product = (category: string, name: string) => ({
      id: randomUUID(),
      name,
      description: '',
      category,
      price: 10_000,
      available: true,
      modifierGroups: [],
    });
    const group = (name: string, minChoices: number) => ({
      id: randomUUID(),
      name,
      minChoices,
      maxChoices: 2,
      modifiers: [
        { id: randomUUID(), name: 'Grande', additionalPrice: 5_000, available: true },
        { id: randomUUID(), name: 'Pequeña', additionalPrice: 0, available: true },
      ],
    });
    await load(db, restaurantId, {
      products: [
        product('Pizzas', 'Margarita'),
        {
          ...product('Bebidas', 'Limonada'),
          modifierGroups: [group('Adiciones', 0), group('Vaso', 1)],
        },
        product('Bebidas', 'Gaseosa'),
      ],
      zones: [],
      openingHours: [],
    });

    const products = await db.database.withRestaurant(restaurantId, (context) =>
      catalog.listProducts(context),
    );

    expect(products.map(({ name }) => name)).toEqual(['Gaseosa', 'Limonada', 'Margarita']);
    const groups = products[1]?.modifierGroups ?? [];
    expect(groups.map(({ name }) => name)).toEqual(['Vaso', 'Adiciones']);
    expect(groups[0]?.modifiers.map(({ name }) => name)).toEqual(['Pequeña', 'Grande']);
  });

  it('never mixes the prices of before and after a change', async () => {
    const [productId, groupId, modifierId] = [randomUUID(), randomUUID(), randomUUID()];
    await load(db, restaurantId, {
      products: [
        {
          id: productId,
          name: 'Pizza',
          description: '',
          category: 'Pizzas',
          price: 22_000,
          available: true,
          modifierGroups: [
            {
              id: groupId,
              name: 'Tamaño',
              minChoices: 1,
              maxChoices: 1,
              modifiers: [{ id: modifierId, name: 'Única', additionalPrice: 0, available: true }],
            },
          ],
        },
      ],
      zones: [],
      openingHours: [],
    });
    // The price moves from the dish to its size while someone reads the menu.
    await db.owner.query('BEGIN');
    await db.owner.query('LOCK TABLE modifiers IN ACCESS EXCLUSIVE MODE');
    const reading = db.database.withRestaurant(restaurantId, (context) => catalog.getMenu(context));
    let waiting = false;
    while (!waiting) {
      const { rowCount } = await db.owner.query(
        "SELECT FROM pg_locks WHERE NOT granted AND relation = 'modifiers'::regclass",
      );
      waiting = rowCount === 1;
    }
    await db.owner.query('UPDATE products SET price = 0 WHERE id = $1', [productId]);
    await db.owner.query('UPDATE modifiers SET additional_price = 22000 WHERE id = $1', [
      modifierId,
    ]);
    await db.owner.query('COMMIT');

    const [pizza] = await reading;
    const size = pizza?.modifierGroups[0]?.modifiers[0];
    expect([pizza?.price, size?.additionalPrice]).toEqual([0, 22_000]);
  });

  it('calculates the hours with the clock, also after midnight in Bogota', async () => {
    const windows = [{ day: 5, open: '18:00', close: '02:00' }];
    await setOpeningHours(db, restaurantId, windows);

    // Friday 23:30, Saturday 01:59 and Saturday 02:00.
    clock.set('2026-12-05T04:30:00Z');
    expect(await openingHours()).toEqual({ windows, status: { open: true } });
    clock.set('2026-12-05T06:59:00Z');
    expect((await openingHours()).status).toEqual({ open: true });
    clock.set('2026-12-05T07:00:00Z');
    expect((await openingHours()).status).toEqual({
      open: false,
      opensAt: new Date('2026-12-11T23:00:00Z'),
    });
  });

  it('fails with hours it does not understand, instead of closing the restaurant in silence', async () => {
    await setOpeningHours(db, restaurantId, [{ day: 7, open: '9am', close: '22:00' }]);

    await expect(openingHours()).rejects.toThrow(
      'El horario guardado del restaurante no es válido',
    );
  });
});
