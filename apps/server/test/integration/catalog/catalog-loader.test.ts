import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { CatalogFile } from '../../../src/modules/catalog/catalog-file.js';
import { CatalogLoader } from '../../../src/modules/catalog/catalog-loader.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { SystemClock } from '../../../src/platform/clock/clock.js';
import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const NAME = 'Restaurante de prueba';

const modifier = (name: string, additionalPrice = 0) => ({ name, additionalPrice });

const burger = {
  name: 'Hamburguesa clásica',
  description: 'Carne de res y queso',
  category: 'Hamburguesas',
  price: 22_000,
  modifierGroups: [
    {
      name: 'Término',
      minChoices: 1,
      maxChoices: 1,
      modifiers: [modifier('Término medio'), modifier('Bien asada')],
    },
    {
      name: 'Adiciones',
      minChoices: 0,
      maxChoices: 3,
      modifiers: [modifier('Tocineta', 4_000), modifier('Queso', 3_000)],
    },
  ],
};
const fries = {
  name: 'Papas a la francesa',
  description: '',
  category: 'Acompañamientos',
  price: 8_000,
  modifierGroups: [],
};
const downtown = { name: 'Centro', neighborhoods: ['La Candelaria'], fee: 5_000 };
const chapinero = { name: 'Chapinero', neighborhoods: ['Marly'], fee: 8_000 };

const FILE: CatalogFile = {
  restaurant: NAME,
  products: [burger, fries],
  zones: [downtown, chapinero],
};

describe('CatalogLoader', () => {
  const catalog = new PostgresCatalog(new SystemClock());
  const loader = new CatalogLoader(catalog);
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

  const load = (file: CatalogFile, inRestaurant = restaurantId) =>
    db.database.withRestaurant(inRestaurant, (context) => loader.load(context, file));

  const products = (inRestaurant = restaurantId) =>
    db.database.withRestaurant(inRestaurant, (context) => catalog.listProducts(context));

  const productNamed = async (name: string) => {
    const product = (await products()).find((candidate) => candidate.name === name);
    if (!product) {
      throw new Error(`No está ${name}`);
    }
    return product;
  };

  const zones = () =>
    db.database.withRestaurant(restaurantId, (context) => catalog.listDeliveryZones(context));

  /** Everything stored, with identifiers and dates, to see that nothing moved. */
  const stored = async (inRestaurant = restaurantId) => {
    const tables: Record<string, unknown>[][] = [];
    for (const table of ['products', 'modifier_groups', 'modifiers', 'delivery_zones']) {
      const { rows } = await db.owner.query<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE restaurant_id = $1 ORDER BY id`,
        [inRestaurant],
      );
      tables.push(rows);
    }
    return tables;
  };

  const setAvailable = async (name: string, available: boolean) => {
    const { id } = await productNamed(name);
    await db.database.withRestaurant(restaurantId, (context) =>
      catalog.setProductAvailability(context, id, available),
    );
  };

  it('loads the whole menu and the zones in an empty restaurant', async () => {
    expect(await load(FILE)).toEqual({
      outcome: 'loaded',
      products: 2,
      zones: 2,
      retiredProducts: [],
      retiredZones: [],
      soldOut: [],
      possiblySoldOut: [],
    });

    expect(await productNamed('Papas a la francesa')).toMatchObject({ ...fries, available: true });
    expect(await productNamed('Hamburguesa clásica')).toMatchObject({
      description: 'Carne de res y queso',
      price: 22_000,
      available: true,
      modifierGroups: [
        {
          name: 'Término',
          minChoices: 1,
          maxChoices: 1,
          modifiers: [
            { name: 'Bien asada', additionalPrice: 0, available: true },
            { name: 'Término medio', additionalPrice: 0, available: true },
          ],
        },
        {
          name: 'Adiciones',
          minChoices: 0,
          maxChoices: 3,
          modifiers: [
            { name: 'Queso', additionalPrice: 3_000, available: true },
            { name: 'Tocineta', additionalPrice: 4_000, available: true },
          ],
        },
      ],
    });
    expect(await zones()).toMatchObject([downtown, chapinero]);
  });

  it('changes nothing when the same file is loaded again', async () => {
    await load(FILE);
    const before = await stored();

    await load(FILE);

    expect(await stored()).toEqual(before);
  });

  it('two loads at the same time leave the menu once', async () => {
    await Promise.all([load(FILE), load(FILE), load(FILE)]);

    const [productRows, groupRows, modifierRows, zoneRows] = await stored();
    expect(productRows).toHaveLength(2);
    expect(groupRows).toHaveLength(2);
    expect(modifierRows).toHaveLength(4);
    expect(zoneRows).toHaveLength(2);
  });

  it('updates what changed and keeps the identifiers, also with other accents or capitals', async () => {
    await load(FILE);
    const before = await productNamed('Hamburguesa clásica');
    const [centro] = await zones();
    const [doneness, extras] = burger.modifierGroups;
    if (!doneness || !extras) {
      throw new Error('Faltan los grupos del ejemplo');
    }

    await load({
      ...FILE,
      products: [
        {
          ...burger,
          name: 'HAMBURGUESA CLASICA',
          description: 'Doble queso',
          price: 24_000,
          modifierGroups: [
            doneness,
            { ...extras, maxChoices: 2, modifiers: [modifier('Tocineta', 5_000)] },
          ],
        },
        fries,
      ],
      zones: [{ ...downtown, neighborhoods: ['Las Nieves'], fee: 6_000 }, chapinero],
    });

    const after = await productNamed('HAMBURGUESA CLASICA');
    expect(after).toMatchObject({ id: before.id, description: 'Doble queso', price: 24_000 });
    expect(after.modifierGroups[0]).toEqual(before.modifierGroups[0]);
    const bacon = before.modifierGroups[1]?.modifiers.find(({ name }) => name === 'Tocineta');
    expect(after.modifierGroups[1]).toEqual({
      ...before.modifierGroups[1],
      maxChoices: 2,
      modifiers: [{ ...bacon, additionalPrice: 5_000 }],
    });
    expect((await zones())[0]).toEqual({ ...centro, neighborhoods: ['Las Nieves'], fee: 6_000 });
  });

  it('removes a group that is no longer in the file: a dish never waits for its options', async () => {
    await load(FILE);

    await load({ ...FILE, products: [{ ...burger, modifierGroups: [] }, fries] });

    expect((await productNamed('Hamburguesa clásica')).modifierGroups).toEqual([]);
    const [, groupRows, modifierRows] = await stored();
    expect([groupRows, modifierRows]).toEqual([[], []]);
  });

  it('T-13 does not bring back what the staff marked as sold out, and says it', async () => {
    await load(FILE);
    await setAvailable('Papas a la francesa', false);
    const medium = (await productNamed('Hamburguesa clásica')).modifierGroups[0]?.modifiers[1];
    await db.database.withRestaurant(restaurantId, (context) =>
      catalog.setModifierAvailability(context, medium?.id ?? '', false),
    );

    const result = await load({ ...FILE, products: [burger, { ...fries, price: 9_000 }] });

    expect(result).toMatchObject({
      soldOut: ['Papas a la francesa', 'Hamburguesa clásica: Término medio'],
    });
    expect(await productNamed('Papas a la francesa')).toMatchObject({
      price: 9_000,
      available: false,
    });
  });

  it('T-13 keeps sold out an option whose group changed its name', async () => {
    await load(FILE);
    const [doneness, extras] = (await productNamed('Hamburguesa clásica')).modifierGroups;
    const bacon = extras?.modifiers.find(({ name }) => name === 'Tocineta');
    await db.database.withRestaurant(restaurantId, (context) =>
      catalog.setModifierAvailability(context, bacon?.id ?? '', false),
    );
    const renamed = burger.modifierGroups.map((group) =>
      group.name === 'Adiciones' ? { ...group, name: 'Extras' } : group,
    );

    const result = await load({
      ...FILE,
      products: [{ ...burger, modifierGroups: renamed }, fries],
    });

    expect(result).toMatchObject({ soldOut: ['Hamburguesa clásica: Tocineta'] });
    const after = (await productNamed('Hamburguesa clásica')).modifierGroups;
    expect(after.map(({ name }) => name)).toEqual(['Término', 'Extras']);
    expect(after[0]).toEqual(doneness);
    expect(after[1]?.modifiers).toContainEqual({ ...bacon, available: false });
  });

  it('T-13 keeps sold out a dish that moved to another category', async () => {
    await load(FILE);
    const { id } = await productNamed('Papas a la francesa');
    await setAvailable('Papas a la francesa', false);

    const result = await load({ ...FILE, products: [burger, { ...fries, category: 'Entradas' }] });

    expect(result).toMatchObject({ retiredProducts: [], soldOut: ['Papas a la francesa'] });
    expect(await products()).toHaveLength(2);
    expect(await productNamed('Papas a la francesa')).toMatchObject({
      id,
      category: 'Entradas',
      available: false,
    });
  });

  it('does not confuse two dishes with the same name in two categories', async () => {
    const pizza = { ...fries, name: 'Hawaiana', category: 'Pizzas', price: 30_000 };
    const other = { ...pizza, category: 'Hamburguesas', price: 24_000 };
    await load({ ...FILE, products: [pizza, other] });
    const before = await products();

    await load({ ...FILE, products: [other, pizza] });

    expect(await products()).toEqual(before);
  });

  it('never gives the identifier of a dish to another with its name', async () => {
    const large = { ...fries, name: 'Hawaiana', category: 'Pizzas familiares', price: 45_000 };
    const small = { ...large, category: 'Pizzas personales', price: 18_000 };
    await load({ ...FILE, products: [large, small] });
    const before = await products();
    const { id } = before.find(({ price }) => price === 45_000) ?? { id: '' };
    await db.database.withRestaurant(restaurantId, (context) =>
      catalog.setProductAvailability(context, id, false),
    );

    // Both categories change at once: nothing says which one is which.
    const result = await load({
      ...FILE,
      products: [
        { ...small, category: 'Personal' },
        { ...large, category: 'Familiar' },
      ],
    });

    const after = await products();
    expect(after).toHaveLength(4);
    for (const old of before) {
      expect(after).toContainEqual({ ...old, available: false });
    }
    expect(result).toMatchObject({
      retiredProducts: ['Hawaiana'],
      soldOut: [],
      possiblySoldOut: ['Hawaiana', 'Hawaiana'],
    });
  });

  it('never gives the identifier of an option to another with its name', async () => {
    const group = (name: string, price: number) => ({
      name,
      minChoices: 0,
      maxChoices: 1,
      modifiers: [modifier('Queso', price)],
    });
    const dish = (...modifierGroups: ReturnType<typeof group>[]) => ({
      ...FILE,
      products: [{ ...burger, modifierGroups }],
    });
    await load(dish(group('Sencillo', 3_000), group('Doble', 6_000)));
    const idsBefore = (await stored())[2]?.map(({ id }) => id);

    await load(dish(group('Porción doble', 6_000), group('Porción sencilla', 3_000)));

    const modifierRows = (await stored())[2] ?? [];
    expect(modifierRows).toHaveLength(2);
    expect(modifierRows.filter(({ id }) => idsBefore?.includes(id))).toEqual([]);
  });

  it('retires what is no longer in the file without deleting it: past orders point to it', async () => {
    await load(FILE);
    const { id } = await productNamed('Papas a la francesa');

    const result = await load({ ...FILE, products: [burger], zones: [chapinero] });

    expect(result).toMatchObject({
      retiredProducts: ['Papas a la francesa'],
      retiredZones: ['Centro'],
      soldOut: [],
    });
    expect(await productNamed('Papas a la francesa')).toMatchObject({ id, available: false });
    expect((await zones()).map(({ name }) => name)).toEqual(['Chapinero']);
    // What was already retired is not news.
    expect(await load({ ...FILE, products: [burger], zones: [chapinero] })).toMatchObject({
      retiredProducts: [],
      retiredZones: [],
    });
  });

  it('brings back a zone, and says that a dish that returns is still sold out', async () => {
    await load(FILE);
    const before = await zones();
    await load({ ...FILE, products: [burger], zones: [chapinero] });

    expect(await load(FILE)).toMatchObject({ soldOut: ['Papas a la francesa'] });

    expect(await zones()).toEqual(before);
  });

  it('does not touch another restaurant with the same menu', async () => {
    const { restaurantId: other } = await createRestaurant(db.owner);
    await load(FILE, other);
    const before = await stored(other);

    await load({ ...FILE, products: [{ ...burger, price: 30_000 }], zones: [downtown] });

    expect(await stored(other)).toEqual(before);
  });

  it('does not load the file of another restaurant', async () => {
    await load(FILE);
    const before = await stored();

    expect(await load({ ...FILE, restaurant: 'Pizzería El Ensayo', products: [fries] })).toEqual({
      outcome: 'other_restaurant',
      name: NAME,
    });

    expect(await stored()).toEqual(before);
  });

  it('leaves everything as it was if something fails', async () => {
    await load(FILE);
    const before = await stored();
    const invalidZone = { ...downtown, name: 'Sur', fee: -1 };

    await expect(
      load({ ...FILE, products: [{ ...burger, price: 1_000 }], zones: [invalidZone] }),
    ).rejects.toThrow();

    expect(await stored()).toEqual(before);
  });
});
