import { describe, expect, it } from '@jest/globals';

import { parseCatalogFile } from './catalog-file.js';

const burger = {
  name: 'Hamburguesa clásica',
  category: 'Hamburguesas',
  price: 22_000,
  modifierGroups: [
    { name: 'Término', minChoices: 1, modifiers: [{ name: 'Medio' }, { name: 'Bien asada' }] },
  ],
};
const downtown = { name: 'Centro', neighborhoods: ['La Candelaria'], fee: 5_000 };
const file = { restaurant: 'La Prueba', products: [burger], zones: [downtown] };

const parse = (content: string) => parseCatalogFile(Buffer.from(content));

const problemsOf = (content: unknown) => {
  const result = parse(typeof content === 'string' ? content : JSON.stringify(content));
  return result.ok ? [] : result.problems;
};

describe('parseCatalogFile', () => {
  it('fills in what may be left out', () => {
    expect(parse(JSON.stringify(file))).toEqual({
      ok: true,
      file: {
        restaurant: 'La Prueba',
        products: [
          {
            ...burger,
            description: '',
            modifierGroups: [
              {
                name: 'Término',
                minChoices: 1,
                maxChoices: 1,
                modifiers: [
                  { name: 'Medio', additionalPrice: 0 },
                  { name: 'Bien asada', additionalPrice: 0 },
                ],
              },
            ],
          },
        ],
        zones: [downtown],
      },
    });
  });

  it('accepts a file saved by a Windows editor', () => {
    expect(problemsOf(`\uFEFF${JSON.stringify(file)}`)).toEqual([]);
  });

  it('rejects a file that is not in UTF-8', () => {
    expect(parseCatalogFile(Buffer.from(JSON.stringify(file), 'latin1'))).toEqual({
      ok: false,
      problems: [expect.stringContaining('UTF-8')],
    });
  });

  it('accepts the same dish name in two categories', () => {
    const products = [
      { name: 'Hawaiana', category: 'Pizzas', price: 30_000 },
      { name: 'Hawaiana', category: 'Hamburguesas', price: 24_000 },
    ];

    expect(problemsOf({ ...file, products })).toEqual([]);
  });

  it('accepts a zone whose name is part of another', () => {
    const zones = [downtown, { name: 'Centro Internacional', fee: 6_000 }];

    expect(problemsOf({ ...file, zones })).toEqual([]);
  });

  it.each(['', '{', 'null', '[]'])('rejects «%s»', (content) => {
    expect(problemsOf(content)).toHaveLength(1);
  });

  // JSON reads 22.000 as 22 and 150.000 as 150: the order would be charged at that price.
  it.each([
    '22.000',
    '150.000',
    '500.000',
    '950.000',
    '1.500',
    '2e4',
    '-5000',
    '22010',
    '"22000"',
    '99000000',
    'null',
  ])('rejects the price %s, and says where it is', (price) => {
    const content = JSON.stringify(file).replace('22000', price);

    expect(problemsOf(content)).toEqual([expect.stringMatching(/^products\[0\]\.price: /)]);
  });

  it.each(['0', '500', '22050'])('accepts the price %s', (price) => {
    expect(problemsOf(JSON.stringify(file).replace('22000', price))).toEqual([]);
  });

  it.each([
    {
      problem: 'a misspelled field',
      content: { ...file, products: [{ ...burger, precio: 1 }] },
      where: 'products[0]: ',
    },
    {
      problem: 'an empty menu, which would retire everything',
      content: { ...file, products: [] },
      where: 'products: ',
    },
    { problem: 'no zones', content: { ...file, zones: [] }, where: 'zones: ' },
    {
      problem: 'a name with nothing to read',
      content: { ...file, products: [{ ...burger, name: ' - ' }] },
      where: 'products[0].name: ',
    },
    {
      problem: 'a name with a control character, which Postgres may not store',
      content: { ...file, products: [{ ...burger, name: 'Ham\u0000burguesa' }] },
      where: 'products[0].name: ',
    },
    {
      problem: 'a name that was already damaged by another program',
      content: { ...file, products: [{ ...burger, name: 'Hamburguesa cl\uFFFDsica' }] },
      where: 'products[0].name: ',
    },
    {
      problem: 'a name with half an emoji, which Postgres may not store',
      content: { ...file, products: [{ ...burger, name: 'Hamburguesa \uD83D' }] },
      where: 'products[0].name: ',
    },
    {
      problem: 'the same dish twice in a category',
      content: { ...file, products: [burger, { ...burger, name: 'HAMBURGUESA CLASICA' }] },
      where: 'products[1].name: ',
    },
    {
      problem: 'the same group twice in a dish',
      content: {
        ...file,
        products: [
          { ...burger, modifierGroups: [burger.modifierGroups[0], burger.modifierGroups[0]] },
        ],
      },
      where: 'products[0].modifierGroups[1].name: ',
    },
    {
      problem: 'the same modifier twice in a group',
      content: {
        ...file,
        products: [
          {
            ...burger,
            modifierGroups: [{ name: 'Salsas', modifiers: [{ name: 'Ajo' }, { name: 'ajo' }] }],
          },
        ],
      },
      where: 'products[0].modifierGroups[0].modifiers[1].name: ',
    },
    {
      problem: 'a group that asks for more than it allows',
      content: {
        ...file,
        products: [{ ...burger, modifierGroups: [{ ...burger.modifierGroups[0], minChoices: 2 }] }],
      },
      where: 'products[0].modifierGroups[0].maxChoices: ',
    },
    {
      problem: 'a group that asks for more than it has: the dish would never be offered',
      content: {
        ...file,
        products: [
          {
            ...burger,
            modifierGroups: [{ ...burger.modifierGroups[0], minChoices: 3, maxChoices: 3 }],
          },
        ],
      },
      where: 'products[0].modifierGroups[0].modifiers: ',
    },
    {
      problem: 'a neighborhood in two zones: no address there could be quoted',
      content: {
        ...file,
        zones: [downtown, { name: 'Sur', neighborhoods: ['la candelaria'], fee: 0 }],
      },
      where: 'zones[1].neighborhoods[0]: ',
    },
    {
      problem: 'a zone named like the neighborhood of another',
      content: { ...file, zones: [downtown, { name: 'La Candelaria', fee: 7_000 }] },
      where: 'zones[1].name: ',
    },
  ])('rejects $problem', ({ content, where }) => {
    expect(problemsOf(content)).toEqual([expect.stringContaining(where)]);
  });

  it('says every problem at once', () => {
    const products = [
      { ...burger, price: 22 },
      { ...burger, name: 'Otra', price: 1.5 },
    ];

    expect(problemsOf({ ...file, products })).toHaveLength(2);
  });
});
