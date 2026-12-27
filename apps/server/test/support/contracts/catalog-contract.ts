import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Catalog, DeliveryAddress } from '../../../src/modules/catalog/catalog.js';
import type { CatalogData } from '../../../src/modules/catalog/fake-catalog.js';
import type { ContractHarness } from './harness.js';

export interface CatalogHarness extends ContractHarness {
  catalog: Catalog;
  /** Stores this data as it is, with its identifiers, in a restaurant that has none. */
  load: (restaurantId: string, data: CatalogData) => Promise<void>;
}

const ALWAYS = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: '00:00', close: '00:00' }));

/** New identifiers each time, because they are unique among all restaurants. */
function exampleData() {
  const id = {
    burger: randomUUID(),
    doneness: randomUUID(),
    medium: randomUUID(),
    wellDone: randomUUID(),
    extras: randomUUID(),
    bacon: randomUUID(),
    fries: randomUUID(),
    soda: randomUUID(),
    downtown: randomUUID(),
    chapinero: randomUUID(),
    heights: randomUUID(),
    closedZone: randomUUID(),
  };
  const modifier = (modifierId: string, name: string, additionalPrice: number) => ({
    id: modifierId,
    name,
    additionalPrice,
    available: true,
  });
  const data: CatalogData = {
    products: [
      {
        id: id.burger,
        name: 'Hamburguesa clásica',
        description: 'Carne de res y queso',
        category: 'Hamburguesas',
        price: 22_000,
        available: true,
        modifierGroups: [
          {
            id: id.doneness,
            name: 'Término',
            minChoices: 1,
            maxChoices: 1,
            modifiers: [
              modifier(id.medium, 'Término medio', 0),
              modifier(id.wellDone, 'Bien asada', 0),
            ],
          },
          {
            id: id.extras,
            name: 'Adiciones',
            minChoices: 0,
            maxChoices: 3,
            modifiers: [modifier(id.bacon, 'Tocineta', 4_000)],
          },
        ],
      },
      {
        id: id.fries,
        name: 'Papas a la francesa',
        description: 'Porción personal',
        category: 'Acompañamientos',
        price: 8_000,
        available: true,
        modifierGroups: [],
      },
      {
        id: id.soda,
        name: 'Gaseosa',
        description: '400 ml',
        category: 'Bebidas',
        price: 5_000,
        available: false,
        modifierGroups: [],
      },
    ],
    zones: [
      {
        id: id.downtown,
        name: 'Centro',
        neighborhoods: ['La Candelaria', 'Las Nieves'],
        fee: 5_000,
        active: true,
      },
      { id: id.chapinero, name: 'Chapinero', neighborhoods: ['Marly'], fee: 8_000, active: true },
      {
        id: id.heights,
        name: 'Cerros',
        neighborhoods: ['Chapinero Alto'],
        fee: 11_000,
        active: true,
      },
      { id: id.closedZone, name: 'Suba', neighborhoods: [], fee: 9_000, active: false },
    ],
    openingHours: ALWAYS,
  };
  return { id, data };
}

/** What every implementation of `Catalog` must meet. */
export function describeCatalogContract(name: string, create: () => Promise<CatalogHarness>): void {
  describe(`contract of the catalog: ${name}`, () => {
    let harness: CatalogHarness;
    let restaurantId: string;
    let otherRestaurantId: string;
    let example: ReturnType<typeof exampleData>;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      otherRestaurantId = await harness.createRestaurant();
      example = exampleData();
      await harness.load(restaurantId, example.data);
    });

    const products = (inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) => harness.catalog.listProducts(context));

    const menu = (inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) => harness.catalog.getMenu(context));

    const search = (query: string) =>
      harness.inRestaurant(restaurantId, (context) => harness.catalog.searchMenu(context, query));

    const setProduct = (productId: string, available: boolean, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.catalog.setProductAvailability(context, productId, available),
      );

    const setModifier = (modifierId: string, available: boolean, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.catalog.setModifierAvailability(context, modifierId, available),
      );

    const quote = (address: DeliveryAddress) =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.catalog.quoteDelivery(context, address),
      );

    const byId = <Row extends { id: string }>(rows: Row[], id: string) =>
      rows.find((row) => row.id === id);

    describe('menu', () => {
      it('lists every product complete, also the sold out ones', async () => {
        const listed = await products();

        expect(listed).toHaveLength(3);
        expect(byId(listed, example.id.soda)).toEqual(example.data.products[2]);
        const burger = byId(listed, example.id.burger);
        expect(byId(burger?.modifierGroups ?? [], example.id.extras)).toEqual(
          example.data.products[0]?.modifierGroups[1],
        );
      });

      it('T-13 only offers what can be ordered', async () => {
        await setModifier(example.id.medium, false);
        await setModifier(example.id.bacon, false);

        const offered = await menu();

        expect(offered.map(({ id }) => id).sort()).toEqual(
          [example.id.burger, example.id.fries].sort(),
        );
        const groups = byId(offered, example.id.burger)?.modifierGroups ?? [];
        expect(groups.flatMap(({ modifiers }) => modifiers.map(({ id }) => id))).toEqual([
          example.id.wellDone,
        ]);
      });

      it('T-13 does not offer a product without enough options in a mandatory group', async () => {
        await setModifier(example.id.medium, false);
        await setModifier(example.id.wellDone, false);

        expect((await menu()).map(({ id }) => id)).toEqual([example.id.fries]);
        expect(await search('hamburguesa')).toEqual({
          products: [],
          soldOut: ['Hamburguesa clásica'],
        });
      });
    });

    describe('search', () => {
      it.each(['Hamburguesa clásica', 'HAMBURGUESA CLASICA', 'clasica'])(
        'finds «%s» without looking at accents or capitals',
        async (query) => {
          const found = await search(query);

          expect(found.products.map(({ id }) => id)).toEqual([example.id.burger]);
          expect(found.soldOut).toEqual([]);
        },
      );

      it('T-13 says that something is sold out, without the identifier to order it', async () => {
        expect(await search('gaseosa')).toEqual({ products: [], soldOut: ['Gaseosa'] });
      });

      it.each(['sushi', '%', ''])('finds nothing for «%s»', async (query) => {
        expect(await search(query)).toEqual({ products: [], soldOut: [] });
      });
    });

    describe('availability', () => {
      it('T-13 is seen in the next reading, sold out and back', async () => {
        const offersFries = async () => (await menu()).some(({ id }) => id === example.id.fries);

        expect(await setProduct(example.id.fries, false)).toEqual({ found: true });
        expect(await offersFries()).toBe(false);
        expect(await setProduct(example.id.fries, true)).toEqual({ found: true });
        expect(await offersFries()).toBe(true);
      });

      it('can be set again to what it already was', async () => {
        expect(await setProduct(example.id.fries, true)).toEqual({ found: true });
        expect(await setModifier(example.id.bacon, true)).toEqual({ found: true });
      });

      it('does not find what does not exist or belongs to another restaurant', async () => {
        expect(await setProduct(randomUUID(), false)).toEqual({ found: false });
        expect(await setModifier(randomUUID(), false)).toEqual({ found: false });
        expect(await setProduct(example.id.fries, false, otherRestaurantId)).toEqual({
          found: false,
        });
        expect(await setModifier(example.id.bacon, false, otherRestaurantId)).toEqual({
          found: false,
        });
        expect(byId(await products(), example.id.fries)?.available).toBe(true);
      });
    });

    it('does not show anything of another restaurant', async () => {
      expect(await products(otherRestaurantId)).toEqual([]);
      expect(await menu(otherRestaurantId)).toEqual([]);
      const zones = await harness.inRestaurant(otherRestaurantId, (context) =>
        harness.catalog.listDeliveryZones(context),
      );
      expect(zones).toEqual([]);
    });

    describe('delivery', () => {
      it('lists only the active zones', async () => {
        const zones = await harness.inRestaurant(restaurantId, (context) =>
          harness.catalog.listDeliveryZones(context),
        );

        expect(zones.map(({ id }) => id).sort()).toEqual(
          [example.id.downtown, example.id.chapinero, example.id.heights].sort(),
        );
        expect(byId(zones, example.id.downtown)).toEqual({
          id: example.id.downtown,
          name: 'Centro',
          neighborhoods: ['La Candelaria', 'Las Nieves'],
          fee: 5_000,
        });
      });

      it.each<{ said: string; address: DeliveryAddress; fee: number }>([
        {
          said: 'the name of the zone',
          address: { address: 'Calle 1 # 2-3', neighborhood: 'centro' },
          fee: 5_000,
        },
        {
          said: 'one of its neighborhoods',
          address: { address: 'Calle 1 # 2-3', neighborhood: 'la CANDELARIA' },
          fee: 5_000,
        },
        {
          said: 'the neighborhood inside the address',
          address: { address: 'Cra 13 # 49-20, Marly, apto 301', neighborhood: null },
          fee: 8_000,
        },
        {
          said: 'a neighborhood that contains the name of another zone',
          address: { address: 'Calle 60 # 3-20', neighborhood: 'Chapinero Alto' },
          fee: 11_000,
        },
      ])('covers an address by $said', async ({ address, fee }) => {
        expect(await quote(address)).toMatchObject({ outcome: 'covered', zone: { fee } });
      });

      it.each<{ said: string; address: DeliveryAddress }>([
        {
          said: 'no neighborhood',
          address: { address: 'Calle 1 # 2-3', neighborhood: null },
        },
        {
          said: 'neighborhoods of two zones',
          address: { address: 'Entre Marly y Las Nieves', neighborhood: null },
        },
        {
          said: 'only part of a word',
          address: { address: 'Calle 1, Centromayor', neighborhood: null },
        },
      ])('asks for the neighborhood when the address has $said', async ({ address }) => {
        expect(await quote(address)).toEqual({ outcome: 'needs_neighborhood' });
      });

      it.each(['Usaquén', 'Suba'])('T-14 does not cover «%s»', async (neighborhood) => {
        expect(await quote({ address: 'Calle 1 # 2-3', neighborhood })).toEqual({
          outcome: 'out_of_coverage',
        });
      });
    });

    describe('opening hours', () => {
      const openingHours = (inRestaurant: string) =>
        harness.inRestaurant(inRestaurant, (context) => harness.catalog.getOpeningHours(context));

      it('is open all day when it opens and closes at the same time', async () => {
        expect(await openingHours(restaurantId)).toEqual({
          windows: ALWAYS,
          status: { open: true },
        });
      });

      it('without hours it is closed and nobody knows until when', async () => {
        await harness.load(otherRestaurantId, { products: [], zones: [], openingHours: [] });

        expect(await openingHours(otherRestaurantId)).toEqual({
          windows: [],
          status: { open: false, opensAt: null },
        });
      });
    });
  });
}
