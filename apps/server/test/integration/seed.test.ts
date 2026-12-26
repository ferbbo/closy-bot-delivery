import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { seedDemoRestaurants } from '../../src/platform/database/demo-restaurants.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

describe('demo restaurants', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedDemoRestaurants(db.ownerUrl);
  });

  afterAll(async () => {
    await db.drop();
  });

  it('are two, each with its own menu, zones, access and the same customer phone', async () => {
    const { rows } = await db.owner.query<Record<string, unknown>>(`
      SELECT
        (SELECT count(*)::int FROM products WHERE restaurant_id = r.id) > 0 AS products,
        (SELECT count(*)::int FROM modifiers WHERE restaurant_id = r.id) > 0 AS modifiers,
        (SELECT count(*)::int FROM delivery_zones WHERE restaurant_id = r.id) > 0 AS zones,
        (SELECT count(*)::int FROM staff_users WHERE restaurant_id = r.id) AS staff,
        (SELECT string_agg(phone, ',') FROM customers WHERE restaurant_id = r.id) AS phones
      FROM restaurants r`);

    const expected = {
      products: true,
      modifiers: true,
      zones: true,
      staff: 1,
      phones: '573000000001',
    };
    expect(rows).toEqual([expected, expected]);
  });

  it('can be loaded again without duplicating or overwriting anything', async () => {
    await db.owner.query(
      "UPDATE products SET available = false WHERE name = 'Papas a la francesa'",
    );
    const count = () =>
      db.owner.query<Record<string, unknown>>(`
        SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM modifiers) AS modifiers,
          (SELECT count(*) FROM products WHERE NOT available) AS unavailable`);
    const before = await count();
    await seedDemoRestaurants(db.ownerUrl);

    expect((await count()).rows).toEqual(before.rows);
  });
});
