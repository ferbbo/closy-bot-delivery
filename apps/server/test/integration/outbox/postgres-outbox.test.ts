import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { type MessageOrigin, Outbox } from '../../../src/modules/outbox/outbox.js';
import { OutboxModule } from '../../../src/modules/outbox/outbox.module.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { Clock, SystemClock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { describeOutboxContract } from '../../support/contracts/outbox-contract.js';
import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import { createChat, enqueueText, storedMessage } from './outbox-fixtures.js';

/** As the sender leaves it when Meta accepts the message. */
async function markSent(db: TestDatabase, outboxMessageId: string): Promise<string> {
  const whatsappMessageId = `wamid.FAKE_${randomUUID()}`;
  await db.owner.query(
    `UPDATE outbox_messages SET status = 'sent', attempts = 1, whatsapp_message_id = $2 WHERE id = $1`,
    [outboxMessageId, whatsappMessageId],
  );
  return whatsappMessageId;
}

describeOutboxContract('PostgresOutbox', async () => {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  const staff = new Map<string, string>();
  return {
    outbox: new PostgresOutbox(alerts, new SystemClock()),
    alerts,
    createRestaurant: async () => {
      const { restaurantId, staffUserId } = await createRestaurant(db.owner);
      staff.set(restaurantId, staffUserId);
      return restaurantId;
    },
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    createConversation: async (restaurantId) => (await createChat(db, restaurantId)).conversationId,
    createStaffUser: (restaurantId) => Promise.resolve(staff.get(restaurantId) ?? ''),
    send: (_restaurantId, outboxMessageId) => markSent(db, outboxMessageId),
    statusOf: async (_restaurantId, outboxMessageId) =>
      (await storedMessage(db, outboxMessageId)).status as never,
    close: () => db.drop(),
  };
});

describe('PostgresOutbox', () => {
  const now = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(now);
  const alerts = new FakePanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  let db: TestDatabase;
  let restaurantId: string;
  let staffUserId: string;
  let chat: Awaited<ReturnType<typeof createChat>>;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(now);
    alerts.published.length = 0;
    ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
    chat = await createChat(db, restaurantId);
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const enqueue = (origin: MessageOrigin, conversationId = chat.conversationId) =>
    inRestaurant((context) => outbox.enqueue(context, { conversationId, text: 'Hola', origin }));

  const count = async (table: 'messages' | 'outbox_messages') => {
    const { rows } = await db.owner.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${table} WHERE restaurant_id = $1`,
      [restaurantId],
    );
    return rows[0]?.count;
  };

  it('is what the processes receive when they ask for the outbox', async () => {
    const module = await Test.createTestingModule({ imports: [OutboxModule] })
      .useMocker((token) => (token === Clock ? clock : token === PanelAlerts ? alerts : undefined))
      .compile();

    expect(module.get(Outbox)).toBeInstanceOf(PostgresOutbox);
  });

  it('writes the thread and the queue, with the author that the origin tells', async () => {
    const turnId = randomUUID();
    const orderId = randomUUID();
    const clickId = randomUUID();
    const enqueued = [
      await enqueue({ kind: 'turn', turnId, tokens: 120 }),
      await enqueue({ kind: 'order_notice', orderId, status: 'rejected' }),
      await enqueue({ kind: 'staff', staffUserId, clickId }),
    ];

    const { rows } = await db.owner.query(
      `SELECT o.id AS "outboxMessageId", m.id AS "messageId", o.idempotency_key AS key,
         m.author, m.turn_id AS "turnId", m.tokens, m.staff_user_id AS "staffUserId", m.kind,
         m.text, o.text AS sent, o.next_attempt_at AS "nextAttemptAt", m.created_at AS "createdAt"
       FROM outbox_messages o JOIN messages m ON m.id = o.message_id
       WHERE o.conversation_id = $1 AND m.conversation_id = $1 ORDER BY o.sequence`,
      [chat.conversationId],
    );
    const common = { kind: 'text', text: 'Hola', sent: 'Hola', nextAttemptAt: now, createdAt: now };
    const nobody = { turnId: null, tokens: 0, staffUserId: null };
    expect(rows).toEqual(
      [
        { ...common, ...nobody, key: `turn:${turnId}`, author: 'bot', turnId, tokens: 120 },
        { ...common, ...nobody, key: `order:${orderId}:rejected`, author: 'bot' },
        { ...common, ...nobody, key: `staff:${clickId}`, author: 'staff', staffUserId },
      ].map((row, index) => ({
        ...row,
        outboxMessageId: enqueued[index]?.outboxMessageId,
        messageId: enqueued[index]?.messageId,
      })),
    );
  });

  it('leaves nothing if the transaction is undone, and can enqueue later', async () => {
    const origin: MessageOrigin = { kind: 'turn', turnId: randomUUID(), tokens: 0 };
    const undone = inRestaurant(async (context) => {
      await outbox.enqueue(context, { ...chat, text: 'Hola', origin });
      throw new Error('Se deshace');
    });

    await expect(undone).rejects.toThrow('Se deshace');
    expect(await count('messages')).toBe(0);
    expect(await count('outbox_messages')).toBe(0);
    expect((await enqueue(origin)).created).toBe(true);
  });

  it('T-38 a repeated origin leaves one entry in the thread and does not undo the rest', async () => {
    const origin: MessageOrigin = { kind: 'staff', staffUserId, clickId: randomUUID() };
    const first = await enqueue(origin);

    const again = await inRestaurant(async (context) => {
      const where = { id: chat.conversationId };
      await context.tx.conversation.update({ where, data: { stalledTurns: 1 } });
      return outbox.enqueue(context, { ...chat, text: 'Otro texto', origin });
    });

    expect(again).toEqual({ ...first, created: false });
    expect(await count('messages')).toBe(1);
    const { rows } = await db.owner.query(
      'SELECT stalled_turns AS turns FROM conversations WHERE id = $1',
      [chat.conversationId],
    );
    expect(rows).toEqual([{ turns: 1 }]);
  });

  it('writes a repeated origin once even from two conversations at the same time', async () => {
    const other = await createChat(db, restaurantId);
    const origin: MessageOrigin = { kind: 'staff', staffUserId, clickId: randomUUID() };

    const both = await Promise.all([enqueue(origin), enqueue(origin, other.conversationId)]);

    expect(both.map(({ created }) => created).sort()).toEqual([false, true]);
    expect(both[0].outboxMessageId).toBe(both[1].outboxMessageId);
    expect(await count('messages')).toBe(1);
  });

  it('T-27 makes a second writer wait, so that the order is the one of the transactions', async () => {
    let second: Promise<string> | undefined;
    const first = await inRestaurant(async (context) => {
      const { outboxMessageId } = await outbox.enqueue(context, {
        ...chat,
        text: 'Primero',
        origin: { kind: 'turn', turnId: randomUUID(), tokens: 0 },
      });
      second = enqueueText(db, outbox, chat, 'Segundo');
      await untilSomeoneWaits();
      return outboxMessageId;
    });
    const secondId = await second;

    const { rows } = await db.owner.query<{ id: string }>(
      'SELECT id FROM outbox_messages WHERE conversation_id = $1 ORDER BY sequence',
      [chat.conversationId],
    );
    expect(rows.map(({ id }) => id)).toEqual([first, secondId]);
  });

  it('holds the conversation before anything is enqueued, and only one of this restaurant', async () => {
    const order: string[] = [];
    let second: Promise<unknown> | undefined;
    await inRestaurant(async (context) => {
      await outbox.lockConversation(context, chat.conversationId);
      second = enqueueText(db, outbox, chat, 'Hola').then(() => order.push('second'));
      await untilSomeoneWaits();
      order.push('first');
    });
    await second;
    expect(order).toEqual(['first', 'second']);

    const other = await createRestaurant(db.owner);
    await expect(
      db.database.withRestaurant(other.restaurantId, (context) =>
        outbox.lockConversation(context, chat.conversationId),
      ),
    ).rejects.toThrow('La conversación no es de este restaurante');
  });

  it('two transactions that already wrote in the thread do not block each other for good', async () => {
    const write = (text: string) =>
      inRestaurant(async (context) => {
        // A row that points at the conversation holds it too, until its transaction ends.
        await context.tx.message.create({
          data: { restaurantId, conversationId: chat.conversationId, author: 'bot', kind: 'text' },
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        await outbox.enqueue(context, {
          ...chat,
          text,
          origin: { kind: 'turn', turnId: randomUUID(), tokens: 0 },
        });
      });

    await Promise.all([write('Uno'), write('Dos')]);

    expect(await count('outbox_messages')).toBe(2);
  });

  it('does not write in the conversation of another restaurant', async () => {
    const other = await createRestaurant(db.owner);
    const theirs = await createChat(db, other.restaurantId);

    await expect(
      enqueue({ kind: 'turn', turnId: randomUUID(), tokens: 0 }, theirs.conversationId),
    ).rejects.toThrow('La conversación no es de este restaurante');
    expect(await count('messages')).toBe(0);
  });

  describe('delivery statuses', () => {
    const failure = (whatsappMessageId: string, errorCode: string | null) =>
      inRestaurant((context) =>
        outbox.recordDeliveryStatus(context, { whatsappMessageId, status: 'failed', errorCode }),
      );

    it.each([
      ['131026', '131026'],
      [null, 'unknown'],
    ])('keeps why Meta could not deliver: %p', async (errorCode, lastError) => {
      const id = await enqueueText(db, outbox, chat, 'Hola');

      expect(await failure(await markSent(db, id), errorCode)).toBe('recorded');
      expect(await storedMessage(db, id)).toMatchObject({ status: 'failed', lastError });
    });

    it('alerts once when the same failure arrives in parallel', async () => {
      const id = await enqueueText(db, outbox, chat, 'Hola');
      const whatsappMessageId = await markSent(db, id);

      const outcomes = await Promise.all([
        failure(whatsappMessageId, '131026'),
        failure(whatsappMessageId, '131026'),
      ]);

      expect(outcomes.sort()).toEqual(['ignored', 'recorded']);
      expect(alerts.published).toHaveLength(1);
    });
  });

  async function untilSomeoneWaits(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rowCount } = await db.owner.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (rowCount) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Nadie quedó esperando');
  }
});
