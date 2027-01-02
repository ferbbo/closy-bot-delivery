import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { createOrder, createRestaurant, PHONE } from './support/fixtures.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

describe('schema', () => {
  let db: TestDatabase;
  let restaurantId: string;
  let staffUserId: string;
  let rows: Awaited<ReturnType<typeof createOrder>>;

  beforeAll(async () => {
    db = await createTestDatabase();
    ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
    rows = await db.database.withRestaurant(restaurantId, createOrder);
  });

  afterAll(async () => {
    await db.drop();
  });

  it('runs on version 16 or later', async () => {
    const { rows: version } = await db.owner.query<{ number: number }>(
      "SELECT current_setting('server_version_num')::int AS number",
    );

    expect(version[0]?.number).toBeGreaterThanOrEqual(160_000);
  });

  it('is the one the migrations create', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        'node_modules/prisma/build/index.js',
        ...['migrate', 'diff', '--from-config-datasource', '--to-schema=prisma/schema.prisma'],
      ],
      {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        env: { ...process.env, DATABASE_MIGRATION_URL: db.ownerUrl },
      },
    );

    expect(stdout).toContain('No difference detected');
  });

  /** Tries to repeat a stored row, with a new id and the given columns changed. */
  async function copyRow(table: string, id: string, changes: Record<string, unknown> = {}) {
    await db.owner.query('BEGIN');
    try {
      await db.owner.query(
        `INSERT INTO ${table}
         SELECT (jsonb_populate_record(original, $2::jsonb)).* FROM ${table} original WHERE id = $1`,
        [id, JSON.stringify({ id: randomUUID(), ...changes })],
      );
    } finally {
      await db.owner.query('ROLLBACK');
    }
  }

  describe('what must be unique', () => {
    it('the phone number of Meta, across restaurants', async () => {
      await expect(copyRow('restaurants', restaurantId)).rejects.toThrow(
        'restaurants_whatsapp_phone_number_id_key',
      );
    });

    it('the message of Meta, across restaurants', async () => {
      await expect(copyRow('messages', rows.messageId)).rejects.toThrow(
        'messages_whatsapp_message_id_key',
      );
    });

    it('the phone of a customer in a restaurant', async () => {
      await expect(copyRow('customers', rows.customerId, { phone: PHONE })).rejects.toThrow(
        'customers_restaurant_id_phone_key',
      );
    });

    it('the open conversation of a customer', async () => {
      await expect(copyRow('conversations', rows.conversationId)).rejects.toThrow(
        'conversations_one_open_per_customer',
      );
      await copyRow('conversations', rows.conversationId, { closed_at: '2026-12-26T00:00:00Z' });
    });

    it('the open cart of a conversation', async () => {
      await expect(copyRow('carts', rows.cartId)).rejects.toThrow(
        'carts_one_open_per_conversation',
      );
      await copyRow('carts', rows.cartId, { closed_at: '2026-12-26T00:00:00Z' });
    });

    it('the order of a cart, and its code in the restaurant', async () => {
      await expect(copyRow('orders', rows.orderId, { code: 'A2' })).rejects.toThrow(
        'orders_restaurant_id_cart_id_key',
      );
      await expect(copyRow('orders', rows.orderId)).rejects.toThrow(
        'orders_restaurant_id_code_key',
      );
    });

    it('the ticket of an order in each destination', async () => {
      await expect(copyRow('kitchen_tickets', rows.ticketId)).rejects.toThrow(
        'kitchen_tickets_restaurant_id_order_id_destination_key',
      );
      await copyRow('kitchen_tickets', rows.ticketId, { destination: 'pos' });
    });

    it('the idempotency key of the outbox in a restaurant', async () => {
      await expect(copyRow('outbox_messages', rows.outboxMessageId)).rejects.toThrow(
        'outbox_messages_restaurant_id_idempotency_key_key',
      );
    });
  });

  describe('what a row may say', () => {
    it.each<
      [constraint: string, table: string, row: keyof typeof rows, change: Record<string, unknown>]
    >([
      ['products_price_check', 'products', 'productId', { price: -1 }],
      ['modifier_groups_choices_check', 'modifier_groups', 'groupId', { min_choices: 2 }],
      ['modifiers_additional_price_check', 'modifiers', 'modifierId', { additional_price: -1 }],
      ['delivery_zones_fee_check', 'delivery_zones', 'zoneId', { fee: -1 }],
      ['customers_phone_check', 'customers', 'customerId', { phone: '+573000000002' }],
      ['conversations_counters_check', 'conversations', 'conversationId', { turn_attempts: -1 }],
      [
        'conversations_pending_turn_check',
        'conversations',
        'conversationId',
        { turn_pending_since: '2026-12-26T00:00:00Z' },
      ],
      [
        'conversations_lease_check',
        'conversations',
        'conversationId',
        { turn_lease_id: randomUUID() },
      ],
      ['messages_customer_check', 'messages', 'messageId', { whatsapp_message_id: null }],
      ['messages_staff_check', 'messages', 'messageId', { author: 'staff' }],
      ['messages_tokens_check', 'messages', 'messageId', { tokens: -1 }],
      ['outbox_messages_attempts_check', 'outbox_messages', 'outboxMessageId', { attempts: -1 }],
      ['outbox_messages_sent_check', 'outbox_messages', 'outboxMessageId', { status: 'sent' }],
      ['carts_items_check', 'carts', 'cartId', { items: {} }],
      ['orders_amounts_check', 'orders', 'orderId', { total: 24_999 }],
      ['orders_paid_check', 'orders', 'orderId', { payment_status: 'paid' }],
      ['orders_paid_check', 'orders', 'orderId', { paid_with: 'nequi' }],
      ['order_items_amounts_check', 'order_items', 'itemId', { quantity: 0 }],
      ['order_items_modifiers_check', 'order_items', 'itemId', { modifiers: {} }],
      ['order_events_kind_check', 'order_events', 'eventId', { kind: 'payment' }],
      ['order_events_staff_check', 'order_events', 'eventId', { actor: 'staff' }],
      [
        'kitchen_tickets_seen_check',
        'kitchen_tickets',
        'ticketId',
        { seen_at: '2026-12-26T00:00:00Z' },
      ],
      ['usage_entries_amounts_check', 'usage_entries', 'usageEntryId', { output_tokens: -1 }],
      [
        'usage_entries_amounts_check',
        'usage_entries',
        'usageEntryId',
        { input_tokens: 0, output_tokens: 0 },
      ],
    ])('%s', async (constraint, table, row, change) => {
      await expect(copyRow(table, rows[row], change)).rejects.toThrow(`"${constraint}"`);
    });

    it.each([
      ['restaurants_whatsapp_number_check', { whatsapp_number: '+573000000000' }],
      ['restaurants_opening_hours_check', { opening_hours: {} }],
      ['restaurants_faqs_check', { faqs: {} }],
      ['restaurants_limits_check', { max_concurrent_turns: 0 }],
    ])('%s', async (constraint, change) => {
      await expect(copyRow('restaurants', restaurantId, change)).rejects.toThrow(`"${constraint}"`);
    });

    it('staff_users_username_check', async () => {
      await expect(copyRow('staff_users', staffUserId, { username: 'Ana' })).rejects.toThrow(
        '"staff_users_username_check"',
      );
    });

    it('accepts a paid order with who, when and with what', async () => {
      await db.owner.query('BEGIN');
      const result = await db.owner.query(
        `UPDATE orders SET payment_status = 'paid', paid_with = 'nequi', paid_at = now(), paid_by_staff_user_id = $1`,
        [staffUserId],
      );
      await db.owner.query('ROLLBACK');

      expect(result.rowCount).toBe(1);
    });
  });

  describe('the application role', () => {
    it('owns nothing and cannot skip the policies', async () => {
      const { rows: roles } = await db.owner.query(
        `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb,
           (SELECT count(*)::int FROM pg_class WHERE relowner = pg_roles.oid) AS owned
         FROM pg_roles WHERE rolname = 'closy_app'`,
      );

      expect(roles).toEqual([
        {
          rolsuper: false,
          rolbypassrls: false,
          rolcreaterole: false,
          rolcreatedb: false,
          owned: 0,
        },
      ]);
    });

    it.each([
      ["INSERT INTO restaurants (name) VALUES ('x')", 'restaurants'],
      ['UPDATE restaurants SET max_concurrent_turns = 100', 'restaurants'],
      ["UPDATE staff_users SET password_hash = 'x'", 'staff_users'],
      ["UPDATE order_events SET detail = '{}'", 'order_events'],
      ['DELETE FROM order_events', 'order_events'],
      ['DELETE FROM orders', 'orders'],
      ['TRUNCATE customers', 'customers'],
      ['SELECT 1 FROM _prisma_migrations', '_prisma_migrations'],
    ])('cannot: %s', async (statement, table) => {
      await expect(db.app.query(statement)).rejects.toThrow(`permission denied for table ${table}`);
    });

    it('has its own access to the schema, not only the one everybody gets', async () => {
      const { rows: grants } = await db.owner.query(
        `SELECT a.privilege_type FROM pg_namespace n, aclexplode(n.nspacl) a
         WHERE n.nspname = 'public' AND a.grantee = 'closy_app'::regrole`,
      );

      expect(grants).toEqual([{ privilege_type: 'USAGE' }]);
    });

    it('is the only one, besides the owner, that can run the functions', async () => {
      const { rows: open } = await db.owner.query(
        `SELECT proname FROM pg_proc
         WHERE pronamespace = 'public'::regnamespace
           AND (has_function_privilege('public', oid, 'EXECUTE') OR NOT has_function_privilege('closy_app', oid, 'EXECUTE'))`,
      );

      expect(open).toEqual([]);
    });
  });
});
