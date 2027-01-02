import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import type { PrismaClient } from '../../src/platform/database/generated/client.js';
import { createOrder, createRestaurant, PHONE } from './support/fixtures.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

const TABLES = [
  'restaurants',
  'staff_users',
  'products',
  'modifier_groups',
  'modifiers',
  'delivery_zones',
  'customers',
  'conversations',
  'messages',
  'outbox_messages',
  'carts',
  'orders',
  'order_items',
  'order_events',
  'kitchen_tickets',
  'usage_entries',
];

/** Of the whole system: nothing of a restaurant is in them, and the application cannot read them. */
const SYSTEM_TABLES = ['system_settings', 'admin_users'];

/** The application has no permission to update them, not even its own rows. */
const NEVER_UPDATED_BY_THE_APP = ['restaurants', 'staff_users', 'order_events', 'usage_entries'];

const POLICY_VIOLATION = 'row-level security policy';

describe('separation between restaurants', () => {
  let db: TestDatabase;
  let first: Awaited<ReturnType<typeof createRestaurant>>;
  let second: Awaited<ReturnType<typeof createRestaurant>>;
  let firstRows: Awaited<ReturnType<typeof createOrder>>;
  let secondRows: Awaited<ReturnType<typeof createOrder>>;

  beforeAll(async () => {
    db = await createTestDatabase();
    first = await createRestaurant(db.owner);
    second = await createRestaurant(db.owner);
    firstRows = await db.database.withRestaurant(first.restaurantId, createOrder);
    secondRows = await db.database.withRestaurant(second.restaurantId, createOrder);
  });

  afterAll(async () => {
    await db.drop();
  });

  /** Runs one statement as the application role, straight on Postgres, and undoes it. */
  async function inPostgresAs(restaurantId: string | undefined, sql: string) {
    await db.app.query('BEGIN');
    try {
      if (restaurantId !== undefined) {
        await db.app.query("SELECT set_config('app.restaurant_id', $1, true)", [restaurantId]);
      }
      return await db.app.query<Record<string, unknown>>(sql);
    } finally {
      await db.app.query('ROLLBACK');
    }
  }

  it('covers every table of the schema', async () => {
    const { rows } = await db.owner.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
    );

    expect(rows.map((row) => row.tablename).sort()).toEqual([...TABLES, ...SYSTEM_TABLES].sort());
  });

  it.each(SYSTEM_TABLES)('the application cannot read nor change %s', async (table) => {
    const { rows } = await db.owner.query<Record<string, boolean>>(
      `SELECT relrowsecurity AS "hasPolicies", has_table_privilege('closy_app', oid, 'SELECT') AS reads,
         has_table_privilege('closy_app', oid, 'INSERT, UPDATE, DELETE, TRUNCATE') AS writes
       FROM pg_class WHERE oid = $1::regclass`,
      [table],
    );

    expect(rows).toEqual([{ hasPolicies: true, reads: false, writes: false }]);
  });

  describe('T-33: a query without a restaurant', () => {
    it.each([undefined, null, '', 'not-a-restaurant'])(
      'fails in the code before reaching the database: %p',
      async (restaurantId) => {
        let reached = false;

        await expect(
          db.database.withRestaurant(restaurantId as unknown as string, () => {
            reached = true;
            return Promise.resolve();
          }),
        ).rejects.toThrow('restaurante');
        expect(reached).toBe(false);
      },
    );

    it.each(TABLES)('sees no row in Postgres: %s', async (table) => {
      const stored = await db.owner.query(`SELECT 1 FROM ${table}`);
      const visible = await inPostgresAs(undefined, `SELECT 1 FROM ${table}`);

      expect(stored.rowCount).toBeGreaterThanOrEqual(2);
      expect(visible.rowCount).toBe(0);
    });

    it('sees no row either in a connection that another restaurant already used', async () => {
      await inPostgresAs(first.restaurantId, 'SELECT 1');

      expect((await inPostgresAs(undefined, 'SELECT 1 FROM orders')).rowCount).toBe(0);
    });

    it('sees no row after the application code worked for a restaurant', async () => {
      await db.database.withRestaurant(first.restaurantId, ({ tx }) => tx.order.count());

      // Reaches into the private client on purpose: it reuses the connection of the line above.
      const { prisma } = db.database as unknown as { prisma: PrismaClient };
      expect(await prisma.order.count()).toBe(0);
    });

    it('cannot write', async () => {
      await expect(
        inPostgresAs(
          undefined,
          `INSERT INTO customers (restaurant_id, phone) VALUES ('${first.restaurantId}', '573000000009')`,
        ),
      ).rejects.toThrow(POLICY_VIOLATION);
    });
  });

  describe('T-34: with the context of one restaurant', () => {
    it.each(TABLES)('only its own rows are visible: %s', async (table) => {
      const column = table === 'restaurants' ? 'id' : 'restaurant_id';
      const { rows } = await inPostgresAs(
        first.restaurantId,
        `SELECT DISTINCT ${column} AS restaurant FROM ${table}`,
      );

      expect(rows).toEqual([{ restaurant: first.restaurantId }]);
    });

    it.each(TABLES.filter((table) => !NEVER_UPDATED_BY_THE_APP.includes(table)))(
      'the rows of another cannot be changed: %s',
      async (table) => {
        const result = await inPostgresAs(
          first.restaurantId,
          `UPDATE ${table} SET restaurant_id = restaurant_id WHERE restaurant_id = '${second.restaurantId}'`,
        );

        expect(result.rowCount).toBe(0);
      },
    );

    it('the rows of another cannot be deleted', async () => {
      const result = await inPostgresAs(first.restaurantId, 'DELETE FROM order_items');

      expect(result.rowCount).toBe(1);
      expect((await db.owner.query('SELECT 1 FROM order_items')).rowCount).toBe(2);
    });

    it('a row cannot be created for another, nor handed over to it', async () => {
      await expect(
        inPostgresAs(
          first.restaurantId,
          `INSERT INTO customers (restaurant_id, phone) VALUES ('${second.restaurantId}', '573000000009')`,
        ),
      ).rejects.toThrow(POLICY_VIOLATION);
      await expect(
        inPostgresAs(
          first.restaurantId,
          `UPDATE outbox_messages SET restaurant_id = '${second.restaurantId}'`,
        ),
      ).rejects.toThrow(POLICY_VIOLATION);
    });

    it('the application code sees only its own rows', async () => {
      const orders = await db.database.withRestaurant(first.restaurantId, ({ tx }) =>
        tx.order.findMany({ select: { id: true } }),
      );
      const foreign = await db.database.withRestaurant(first.restaurantId, ({ tx }) =>
        tx.order.findUnique({ where: { id: secondRows.orderId } }),
      );

      expect(orders).toEqual([{ id: firstRows.orderId }]);
      expect(foreign).toBeNull();
    });

    it('two restaurants at the same time never mix', async () => {
      const seen = await Promise.all(
        Array.from({ length: 20 }, (_, index) => {
          const { restaurantId } = index % 2 === 0 ? first : second;
          return db.database.withRestaurant(restaurantId, async ({ tx }) => {
            const [customer] = await tx.customer.findMany();
            return customer?.restaurantId === restaurantId;
          });
        }),
      );

      expect(seen).toEqual(Array.from({ length: 20 }, () => true));
    });

    // As the owner, who skips the policies: the composite keys have to be enough by themselves.
    it.each([
      ['orders', 'customer_id', 'customerId'],
      ['orders', 'conversation_id', 'conversationId'],
      ['orders', 'delivery_zone_id', 'zoneId'],
      ['orders', 'cart_id', 'cartId'],
      ['orders', 'receipt_message_id', 'messageId'],
      ['order_items', 'product_id', 'productId'],
      ['order_items', 'order_id', 'orderId'],
      ['kitchen_tickets', 'order_id', 'orderId'],
      ['conversations', 'customer_id', 'customerId'],
      ['modifiers', 'modifier_group_id', 'groupId'],
    ] as const)('the database rejects a crossed reference: %s.%s', async (table, column, row) => {
      await expect(
        db.owner.query(`UPDATE ${table} SET ${column} = $1 WHERE restaurant_id = $2`, [
          secondRows[row],
          first.restaurantId,
        ]),
      ).rejects.toThrow('foreign key constraint');
    });

    it('every foreign key between business tables includes the restaurant', async () => {
      const { rows } = await db.owner.query<{ name: string }>(`
        SELECT c.conname AS name
        FROM pg_constraint c
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
          AND c.confrelid <> 'restaurants'::regclass
          AND NOT EXISTS (
            SELECT FROM unnest(c.conkey, c.confkey) AS pair (child, parent)
            JOIN pg_attribute child ON child.attrelid = c.conrelid AND child.attnum = pair.child
            JOIN pg_attribute parent ON parent.attrelid = c.confrelid AND parent.attnum = pair.parent
            WHERE child.attname = 'restaurant_id' AND parent.attname = 'restaurant_id'
          )`);

      expect(rows).toEqual([]);
    });
  });

  it('T-35: the same phone in two restaurants is two customers, with nothing in common', async () => {
    const customerOf = (restaurantId: string) =>
      db.database.withRestaurant(restaurantId, ({ tx }) =>
        tx.customer.findMany({
          where: { phone: PHONE },
          select: {
            id: true,
            conversations: { select: { id: true, messages: true, carts: true } },
          },
        }),
      );
    const [ofFirst, ofSecond] = await Promise.all([
      customerOf(first.restaurantId),
      customerOf(second.restaurantId),
    ]);

    expect(ofFirst).toMatchObject([
      {
        id: firstRows.customerId,
        conversations: [
          {
            id: firstRows.conversationId,
            messages: [{ id: firstRows.messageId }],
            carts: [{ id: firstRows.cartId }],
          },
        ],
      },
    ]);
    expect(ofSecond).toMatchObject([
      {
        id: secondRows.customerId,
        conversations: [
          {
            id: secondRows.conversationId,
            messages: [{ id: secondRows.messageId }],
            carts: [{ id: secondRows.cartId }],
          },
        ],
      },
    ]);
  });
});
