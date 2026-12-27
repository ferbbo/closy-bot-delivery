import { z } from 'zod';

import { normalize } from './words.js';

const PESOS_RULE =
  'debe ser 0, o entre 500 y 10000000 en múltiplos de 50; sin puntos de miles (22000)';

/** No real price is outside these limits: one that is, such as 22, was meant to be another. */
const pesos = z
  .number({ error: PESOS_RULE })
  .refine((value) => value === 0 || (value >= 500 && value <= 10_000_000 && value % 50 === 0), {
    error: PESOS_RULE,
  });

/** Control characters, halves of an emoji and the mark that replaces a letter that was lost. */
const UNREADABLE = /[\p{Cc}\p{Cs}\uFFFD]/u;

const text = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .refine((value) => !UNREADABLE.test(value), {
      error: 'tiene signos ilegibles o saltos de línea',
    });

const name = text(100).refine((value) => normalize(value) !== '', {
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
    description: text(500).default(''),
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

export type CatalogFileResult = { ok: true; file: CatalogFile } | { ok: false; problems: string[] };

/** Two rows with the same key are the same one, even if their accents or capitals are different. */
export const nameKey = ({ name }: { name: string }) => normalize(name);
export const productKey = ({ category, name }: { category: string; name: string }) =>
  `${normalize(category)}/${normalize(name)}`;

/** Every problem, with its place in the file: whoever fixes it does not have to run it many times. */
export function parseCatalogFile(content: Uint8Array): CatalogFileResult {
  let text: string;
  try {
    // It also drops the invisible mark that some Windows editors write at the start.
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return { ok: false, problems: ['El archivo no está en UTF-8: guárdalo con esa codificación'] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text, keepWrittenDecimals);
  } catch {
    return { ok: false, problems: ['El archivo no es un JSON válido'] };
  }
  const result = catalogFileSchema.safeParse(json, { error: z.locales.es().localeError });
  if (result.success) {
    return { ok: true, file: result.data };
  }
  return {
    ok: false,
    problems: result.error.issues.map(({ path, message }) => `${placeOf(path)}: ${message}`),
  };
}

/**
 * JSON reads `22.000` as 22 and `500.000` as 500, and whoever writes a menu in pesos may well write
 * it like that. No number of the file has decimals, so those stay as text and the schema rejects
 * them in their place.
 */
function keepWrittenDecimals(_key: string, value: unknown, context?: { source?: string }): unknown {
  const written = context?.source;
  return typeof value === 'number' && written !== undefined && !/^-?\d+$/.test(written)
    ? written
    : value;
}

function placeOf(path: PropertyKey[]): string {
  const place = path
    .map((step) => (typeof step === 'number' ? `[${step.toString()}]` : `.${String(step)}`))
    .join('');
  return place.replace(/^\./, '') || 'archivo';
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
