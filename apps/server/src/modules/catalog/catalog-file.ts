import { z } from 'zod';

import { type JsonFileResult, parseJsonFile, readableText } from '../../platform/text/json-file.js';
import { normalize } from './words.js';

const PESOS_RULE =
  'debe ser 0, o entre 500 y 10000000 en múltiplos de 50; sin puntos de miles (22000)';

/** No real price is outside these limits: one that is, such as 22, was meant to be another. */
const pesos = z
  .number({ error: PESOS_RULE })
  .refine((value) => value === 0 || (value >= 500 && value <= 10_000_000 && value % 50 === 0), {
    error: PESOS_RULE,
  });

const name = readableText(100).refine((value) => normalize(value) !== '', {
  error: 'debe tener letras o números',
});

const modifierSchema = z.strictObject({ name, additionalPrice: pesos.default(0) });

const modifierGroupSchema = z
  .strictObject({
    name,
    minChoices: z.int().min(0).default(0),
    maxChoices: z.int().min(1).max(100).default(1),
    modifiers: z.array(modifierSchema).min(1),
  })
  .superRefine(({ minChoices, maxChoices, modifiers }, context) => {
    if (minChoices > maxChoices) {
      context.addIssue({
        code: 'custom',
        path: ['maxChoices'],
        message: 'es menor que minChoices',
      });
    } else if (minChoices > modifiers.length) {
      context.addIssue({
        code: 'custom',
        path: ['modifiers'],
        message: 'hay menos opciones que minChoices: el plato nunca se ofrecería',
      });
    }
    rejectRepeated(context, modifiers, 'modifiers', nameKey);
  });

const productSchema = z
  .strictObject({
    name,
    description: readableText(500).default(''),
    category: name,
    price: pesos,
    modifierGroups: z.array(modifierGroupSchema).default([]),
  })
  .superRefine(({ modifierGroups }, context) => {
    rejectRepeated(context, modifierGroups, 'modifierGroups', nameKey);
  });

const zoneSchema = z.strictObject({
  name,
  neighborhoods: z.array(name).default([]),
  fee: pesos,
});

const catalogFileSchema = z
  .strictObject({
    /** Its name, as it is stored: it keeps the menu of one restaurant from reaching another. */
    restaurant: name,
    products: z.array(productSchema).min(1),
    zones: z.array(zoneSchema).min(1),
  })
  .superRefine(({ products, zones }, context) => {
    rejectRepeated(context, products, 'products', productKey);
    rejectSharedNeighborhoods(context, zones);
  });

export type CatalogFile = z.infer<typeof catalogFileSchema>;

/** Two rows with the same key are the same one, even if their accents or capitals are different. */
export const nameKey = ({ name }: { name: string }) => normalize(name);
export const productKey = ({ category, name }: { category: string; name: string }) =>
  `${normalize(category)}/${normalize(name)}`;

/** Every problem, with its place in the file: whoever fixes it does not have to run it many times. */
export function parseCatalogFile(content: Uint8Array): JsonFileResult<CatalogFile> {
  return parseJsonFile(content, catalogFileSchema);
}

function rejectRepeated<Row>(
  context: z.RefinementCtx,
  rows: Row[],
  field: string,
  keyOf: (row: Row) => string,
): void {
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const key = keyOf(row);
    if (seen.has(key)) {
      context.addIssue({
        code: 'custom',
        path: [field, index, 'name'],
        message: 'está repetido',
      });
    }
    seen.add(key);
  });
}

/** An address there would belong to both zones, and the customer could not say anything else. */
function rejectSharedNeighborhoods(
  context: z.RefinementCtx,
  zones: z.infer<typeof zoneSchema>[],
): void {
  const owners = new Map<string, number>();
  zones.forEach((zone, index) => {
    const names: [string, (string | number)[]][] = [
      [zone.name, ['name']],
      ...zone.neighborhoods.map((neighborhood, position): [string, (string | number)[]] => [
        neighborhood,
        ['neighborhoods', position],
      ]),
    ];
    for (const [placeName, path] of names) {
      const key = normalize(placeName);
      const owner = owners.get(key) ?? index;
      if (owner !== index) {
        context.addIssue({
          code: 'custom',
          path: ['zones', index, ...path],
          message: `ya está en la zona «${zones[owner]?.name ?? ''}»`,
        });
      }
      owners.set(key, owner);
    }
  });
}
