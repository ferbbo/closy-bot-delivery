import { randomUUID } from 'node:crypto';

import type { RestaurantContext } from '../../platform/database/database.js';
import type { Catalog } from './catalog.js';
import { type CatalogFile, nameKey, productKey } from './catalog-file.js';

export type LoadResult =
  | {
      outcome: 'loaded';
      products: number;
      zones: number;
      /** No longer in the file. They stay stored, because past orders point to them. */
      retiredProducts: string[];
      retiredZones: string[];
      /** In the file, but sold out before the load, which never makes something available. */
      soldOut: string[];
      /**
       * On sale as new, but something sold out had that name and the file does not say whether it is
       * the same: only a person knows.
       */
      possiblySoldOut: string[];
    }
  /** The file is of a restaurant with another name. This is the real one. */
  | { outcome: 'other_restaurant'; name: string };

interface StoredZone {
  id: string;
  name: string;
  active: boolean;
}

/**
 * Makes the menu and the zones be those of the file. A row that is still there keeps its identifier,
 * which carts and orders use, and its availability, which belongs to the staff.
 */
export class CatalogLoader {
  constructor(private readonly catalog: Catalog) {}

  /** Everything goes in the transaction it receives: customers see the whole change or none. */
  async load(context: RestaurantContext, file: CatalogFile): Promise<LoadResult> {
    const { tx, restaurantId } = context;
    const { name } = await tx.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { name: true },
    });
    if (name !== file.restaurant) {
      return { outcome: 'other_restaurant', name };
    }
    // No unique key protects the names, so two loads at once would add every new dish twice.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`catalog:load:${restaurantId}`}, 0))`;
    const products = await this.loadProducts(context, file.products);
    const zones = await this.loadZones(context, file.zones);
    return {
      outcome: 'loaded',
      products: file.products.length,
      zones: file.zones.length,
      retiredProducts: products.retired,
      retiredZones: zones.retired,
      soldOut: products.soldOut,
      possiblySoldOut: products.possiblySoldOut,
    };
  }

  private async loadProducts(
    context: RestaurantContext,
    products: CatalogFile['products'],
  ): Promise<{ retired: string[]; soldOut: string[]; possiblySoldOut: string[] }> {
    const { tx, restaurantId } = context;
    const stored = await this.catalog.listProducts(context);
    // One that changes category is still the same: it keeps its identifier and stays sold out.
    const matched = matchRows(products, stored, productKey, nameKey);
    const options = matched.rows.map(({ id: productId, row, before }) => {
      const groups = matchRows(row.modifierGroups, before?.modifierGroups ?? [], nameKey);
      // The same with an option and its group.
      const modifiers = matchRows(
        groups.rows.flatMap((group) =>
          group.row.modifiers.map((modifier) => ({
            ...modifier,
            groupId: group.id,
            category: group.row.name,
          })),
        ),
        (before?.modifierGroups ?? []).flatMap((group) =>
          group.modifiers.map((modifier) => ({ ...modifier, category: group.name })),
        ),
        productKey,
        nameKey,
      );
      return { productId, productName: row.name, groups, modifiers };
    });

    await upsertProducts(
      context,
      matched.rows.map(({ id, row: { name, description, category, price } }) => ({
        id,
        name,
        description,
        category,
        price,
      })),
    );
    await upsertGroups(
      context,
      options.flatMap(({ productId, groups }) =>
        groups.rows.map(({ id, row: { name, minChoices, maxChoices } }) => ({
          id,
          product_id: productId,
          name,
          min_choices: minChoices,
          max_choices: maxChoices,
        })),
      ),
    );
    await upsertModifiers(
      context,
      options.flatMap(({ modifiers }) =>
        modifiers.rows.map(({ id, row: { groupId, name, additionalPrice } }) => ({
          id,
          modifier_group_id: groupId,
          name,
          additional_price: additionalPrice,
        })),
      ),
    );

    // Nothing points to a group or a modifier: orders copy what they sold.
    const oldModifiers = options.flatMap(({ modifiers }) => modifiers.missing);
    const oldGroups = options.flatMap(({ groups }) => groups.missing);
    await tx.modifier.deleteMany({ where: { restaurantId, id: { in: idsOf(oldModifiers) } } });
    await tx.modifierGroup.deleteMany({ where: { restaurantId, id: { in: idsOf(oldGroups) } } });
    const retired = matched.missing.filter(({ available }) => available);
    await tx.product.updateMany({
      where: { restaurantId, id: { in: idsOf(retired) } },
      data: { available: false },
    });

    const loaded = [
      { of: '', ...matched },
      ...options.map(({ productName, modifiers }) => ({ of: `${productName}: `, ...modifiers })),
    ];
    return {
      retired: retired.map(({ name }) => name),
      soldOut: loaded.flatMap(({ of, rows }) =>
        rows
          .filter(({ before }) => before?.available === false)
          .map(({ row }) => `${of}${row.name}`),
      ),
      possiblySoldOut: loaded.flatMap(({ of, rows, missing }) => {
        const gone = new Set(missing.filter(({ available }) => !available).map(nameKey));
        return rows
          .filter(({ row, before }) => !before && gone.has(nameKey(row)))
          .map(({ row }) => `${of}${row.name}`);
      }),
    };
  }

  private async loadZones(
    context: RestaurantContext,
    zones: CatalogFile['zones'],
  ): Promise<{ retired: string[] }> {
    const { tx, restaurantId } = context;
    const stored: StoredZone[] = await tx.deliveryZone.findMany({
      where: { restaurantId },
      // If a name is repeated, the one in use is the one that continues.
      orderBy: [{ active: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, active: true },
    });
    const { rows, missing } = matchRows(zones, stored, nameKey);
    await upsertZones(
      context,
      rows.map(({ id, row }) => ({ id, ...row })),
    );
    const retired = missing.filter(({ active }) => active);
    await tx.deliveryZone.updateMany({
      where: { restaurantId, id: { in: idsOf(retired) } },
      data: { active: false },
    });
    return { retired: retired.map(({ name }) => name) };
  }
}

/**
 * Each row of the file with the stored one it continues, and what is stored but not in the file. The
 * looser key only decides when a single row of each side is left with it: an identifier must never
 * pass to something else, because carts would change what they hold.
 */
function matchRows<Row extends Key, Stored extends Key & { id: string }, Key>(
  rows: Row[],
  stored: Stored[],
  keyOf: (row: Key) => string,
  looserKeyOf?: (row: Key) => string,
): { rows: { id: string; row: Row; before: Stored | undefined }[]; missing: Stored[] } {
  const pending = new Set(stored);
  const matches = new Map<Row, Stored>();
  const match = (row: Row, before: Stored | undefined) => {
    if (before) {
      matches.set(row, before);
      pending.delete(before);
    }
  };
  for (const row of rows) {
    match(
      row,
      [...pending].find((candidate) => keyOf(candidate) === keyOf(row)),
    );
  }
  if (looserKeyOf) {
    const rowsLeft = groupBy(
      rows.filter((row) => !matches.has(row)),
      looserKeyOf,
    );
    const storedLeft = groupBy([...pending], looserKeyOf);
    for (const [key, [row, ...otherRows]] of rowsLeft) {
      const [before, ...others] = storedLeft.get(key) ?? [];
      if (row && otherRows.length === 0 && others.length === 0) {
        match(row, before);
      }
    }
  }
  return {
    rows: rows.map((row) => {
      const before = matches.get(row);
      return { id: before?.id ?? randomUUID(), row, before };
    }),
    missing: [...pending],
  };
}

function groupBy<Row>(rows: Row[], keyOf: (row: Row) => string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  }
  return groups;
}

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id);

// One statement per table, whatever the size of the menu: the transaction is short even far from
// the database. They only write the rows that changed, and never `available`.

async function upsertProducts({ tx, restaurantId }: RestaurantContext, rows: object[]) {
  await tx.$executeRaw`
    INSERT INTO products AS stored (id, restaurant_id, name, description, category, price)
    SELECT id, ${restaurantId}::uuid, name, description, category, price
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS file(id uuid, name text, description text, category text, price int)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      category = EXCLUDED.category,
      price = EXCLUDED.price,
      updated_at = now()
    WHERE (stored.name, stored.description, stored.category, stored.price)
      IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.description, EXCLUDED.category, EXCLUDED.price)`;
}

async function upsertGroups({ tx, restaurantId }: RestaurantContext, rows: object[]) {
  await tx.$executeRaw`
    INSERT INTO modifier_groups AS stored
      (id, restaurant_id, product_id, name, min_choices, max_choices)
    SELECT id, ${restaurantId}::uuid, product_id, name, min_choices, max_choices
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS file(id uuid, product_id uuid, name text, min_choices int, max_choices int)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      min_choices = EXCLUDED.min_choices,
      max_choices = EXCLUDED.max_choices
    WHERE (stored.name, stored.min_choices, stored.max_choices)
      IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.min_choices, EXCLUDED.max_choices)`;
}

async function upsertModifiers({ tx, restaurantId }: RestaurantContext, rows: object[]) {
  await tx.$executeRaw`
    INSERT INTO modifiers AS stored (id, restaurant_id, modifier_group_id, name, additional_price)
    SELECT id, ${restaurantId}::uuid, modifier_group_id, name, additional_price
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS file(id uuid, modifier_group_id uuid, name text, additional_price int)
    ON CONFLICT (id) DO UPDATE SET
      modifier_group_id = EXCLUDED.modifier_group_id,
      name = EXCLUDED.name,
      additional_price = EXCLUDED.additional_price
    WHERE (stored.modifier_group_id, stored.name, stored.additional_price)
      IS DISTINCT FROM (EXCLUDED.modifier_group_id, EXCLUDED.name, EXCLUDED.additional_price)`;
}

async function upsertZones({ tx, restaurantId }: RestaurantContext, rows: object[]) {
  await tx.$executeRaw`
    INSERT INTO delivery_zones AS stored (id, restaurant_id, name, neighborhoods, fee)
    SELECT id, ${restaurantId}::uuid, name, neighborhoods, fee
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS file(id uuid, name text, neighborhoods text[], fee int)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      neighborhoods = EXCLUDED.neighborhoods,
      fee = EXCLUDED.fee,
      active = true
    WHERE (stored.name, stored.neighborhoods, stored.fee, stored.active)
      IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.neighborhoods, EXCLUDED.fee, true)`;
}
