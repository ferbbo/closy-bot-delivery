import { describe, expect, it } from '@jest/globals';

import type { Modifier, Product } from './catalog.js';
import { asOffered, searchProducts } from './menu.js';

const product = (name: string, changes: Partial<Product> = {}): Product => ({
  id: name,
  name,
  description: '',
  category: 'Otros',
  price: 10_000,
  available: true,
  modifierGroups: [],
  ...changes,
});

const modifier = (name: string, available = true): Modifier => ({
  id: name,
  name,
  additionalPrice: 0,
  available,
});

const group = (minChoices: number, modifiers: Modifier[]) => ({
  id: 'group',
  name: 'Opciones',
  minChoices,
  maxChoices: 2,
  modifiers,
});

describe('asOffered', () => {
  it('T-13 leaves out what is sold out and keeps the rest as it is', () => {
    const pizza = product('Pizza', {
      modifierGroups: [group(1, [modifier('Mediana'), modifier('Familiar', false)])],
    });

    expect(asOffered(pizza)).toEqual({
      ...pizza,
      modifierGroups: [group(1, [modifier('Mediana')])],
    });
    expect(asOffered({ ...pizza, available: false })).toBeUndefined();
  });

  it('T-13 needs as many options as the group demands', () => {
    const combo = (available: boolean) =>
      product('Combo', { modifierGroups: [group(2, [modifier('A'), modifier('B', available)])] });

    expect(asOffered(combo(true))).toBeDefined();
    expect(asOffered(combo(false))).toBeUndefined();
  });

  it('still offers a dish whose optional group has nothing left', () => {
    const fries = product('Papas', { modifierGroups: [group(0, [modifier('Queso', false)])] });

    expect(asOffered(fries)).toEqual(product('Papas', { modifierGroups: [group(0, [])] }));
  });
});

describe('searchProducts', () => {
  const single = product('Hamburguesa sencilla', { category: 'Hamburguesas' });
  const double = product('Hamburguesa doble', {
    category: 'Hamburguesas',
    description: 'Dos carnes con queso',
  });
  const fries = product('Papas a la francesa', { category: 'Acompañamientos' });
  const cheese = product('Palitos de queso', { category: 'Acompañamientos' });
  const small = product('Coca-Cola 400 ml', { category: 'Bebidas' });
  const large = product('Coca-Cola 1.5 L', { category: 'Bebidas' });
  const special = product('La Bestia', { category: 'Hamburguesas', description: 'Triple carne' });
  const menu = [double, single, special, cheese, fries, small, large];

  const search = (query: string, products = menu) =>
    searchProducts(products, query).products.map(({ name }) => name);

  it.each([
    ['hamburguesas sencillas', ['Hamburguesa sencilla']],
    ['Me regalas una hamburguesa doble, porfa', ['Hamburguesa doble']],
    ['coca 400', ['Coca-Cola 400 ml']],
    ['coca', ['Coca-Cola 400 ml', 'Coca-Cola 1.5 L']],
    ['acompañamiento', ['Palitos de queso', 'Papas a la francesa']],
  ])('«%s» finds only the best matches', (query, names) => {
    expect(search(query)).toEqual(names);
  });

  it('puts first what matches in the name, before the category and the description', () => {
    expect(search('hamburguesa')).toEqual([
      'Hamburguesa doble',
      'Hamburguesa sencilla',
      'La Bestia',
    ]);
    expect(search('queso')).toEqual(['Palitos de queso', 'Hamburguesa doble']);
  });

  it('finds every dish of a query that names several', () => {
    expect(search('hamburguesa doble con papas')).toEqual([
      'Hamburguesa doble',
      'Papas a la francesa',
    ]);
  });

  it('finds the dish although the query also names something that does not exist', () => {
    expect(search('hamburguesa doble vegana')).toEqual(['Hamburguesa doble']);
  });

  it.each([
    ['postre', 'Postres'],
    ['postres', 'Postre'],
    ['carne', 'Carnes'],
    ['cafés', 'Café americano'],
    ['arroces', 'Arroz con pollo'],
    ['jamón', 'Jamones'],
    ['aves', 'Ave María'],
  ])('«%s» finds «%s», in singular or in plural', (query, name) => {
    expect(search(query, [product(name)])).toEqual([name]);
  });

  it.each(['sushi', 'la', 'de', '¿?', ''])('finds nothing for «%s»', (query) => {
    expect(searchProducts(menu, query)).toEqual({ products: [], soldOut: [] });
  });

  it('T-13 says that the dish they asked for is sold out, without offering another as if it was it', () => {
    const products = [{ ...double, available: false }, single];

    expect(searchProducts(products, 'hamburguesa doble')).toEqual({
      products: [],
      soldOut: ['Hamburguesa doble'],
    });
    expect(searchProducts(products, 'hamburguesa')).toEqual({
      products: [single],
      soldOut: ['Hamburguesa doble'],
    });
  });
});
