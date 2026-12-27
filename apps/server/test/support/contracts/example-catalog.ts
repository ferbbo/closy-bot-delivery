import { randomUUID } from 'node:crypto';

import type { CatalogData } from '../../../src/modules/catalog/fake-catalog.js';

const ALWAYS = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: '00:00', close: '00:00' }));

/** New identifiers each time, because they are unique among all restaurants. */
export function exampleCatalog() {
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

export type ExampleCatalog = ReturnType<typeof exampleCatalog>;
