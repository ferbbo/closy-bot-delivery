import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { CallTally } from '../../../src/platform/ai/call-tally.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { Database } from '../../../src/platform/database/database.js';
import { FakeOpsChannel } from '../../../src/platform/signals/ops-channel.js';
import { SignalWatch } from '../../../src/platform/signals/signal-watch.js';
import { recordingLogger } from '../../support/recording-logger.js';
import { createConversation, createOrder, createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const NOW = new Date('2026-12-29T00:30:00Z');
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1_000);
const DAY = 24 * 60 * 60;

describe('signals of the system', () => {
  let db: TestDatabase;
  let nextPhone = 573_000_000_100;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
  });

  afterAll(async () => {
    await db.drop();
  });

  /** In a restaurant of its own: whoever operates the system looks at all of them at once. */
  async function openConversation() {
    const { restaurantId } = await createRestaurant(db.owner);
    return db.database.withRestaurant(restaurantId, async (context) => {
      const { conversationId } = await createConversation(context, (nextPhone++).toString());
      return { restaurantId, conversationId };
    });
  }
  type Place = Awaited<ReturnType<typeof openConversation>>;

  const waitSince = ({ conversationId }: Place, since: Date | null) =>
    db.owner.query(
      'UPDATE conversations SET turn_pending_since = $2, turn_ready_at = $2 WHERE id = $1',
      [conversationId, since],
    );

  /** Two messages of the customer and an answer that took so long since the last one. */
  async function answerIn(
    { restaurantId, conversationId }: Place,
    seconds: number,
    answeredAt = ago(60),
  ) {
    const turnId = randomUUID();
    const askedAt = new Date(answeredAt.getTime() - seconds * 1_000);
    for (const [author, at] of [
      ['customer', new Date(askedAt.getTime() - 100_000)],
      ['customer', askedAt],
      ['bot', answeredAt],
    ] as const) {
      await db.owner.query(
        `INSERT INTO messages (restaurant_id, conversation_id, author, kind, text, turn_id, created_at, whatsapp_message_id)
         VALUES ($1, $2, $3, 'text', 'Hola', $4, $5, $6)`,
        [restaurantId, conversationId, author, turnId, at, `wamid.${randomUUID()}`],
      );
    }
  }

  const failMessage = ({ restaurantId, conversationId }: Place, at: Date) =>
    db.owner.query(
      `INSERT INTO outbox_messages (restaurant_id, conversation_id, text, status, idempotency_key, updated_at)
       VALUES ($1, $2, 'Hola', 'failed', $3, $4)`,
      [restaurantId, conversationId, randomUUID(), at],
    );

  describe('what Postgres measures', () => {
    it('without anything to look at, it does not invent a problem', async () => {
      expect(await db.database.readSignals(NOW)).toEqual({
        oldest_pending_turn: null,
        slow_turns: null,
        failed_messages: 0,
        database_connections: expect.any(Number),
      });
      expect(await db.database.readWeeklySignals(NOW)).toEqual({
        tokens_per_order: null,
        messages_per_order: null,
      });
    });

    it('finds who has waited the longest in any restaurant', async () => {
      await waitSince(await openConversation(), ago(12));
      await waitSince(await openConversation(), ago(47));
      await openConversation();

      expect(await db.database.readSignals(NOW)).toMatchObject({ oldest_pending_turn: 47 });
    });

    it('takes the answer that 95 of every 100 do not exceed, since the last message', async () => {
      const place = await openConversation();
      for (let turn = 0; turn < 18; turn += 1) {
        await answerIn(place, 5);
      }
      await answerIn(place, 21);
      // Of an hour ago: it does not count, not even to complete the twenty.
      await answerIn(place, 300, ago(60 * 60));
      expect(await db.database.readSignals(NOW)).toMatchObject({ slow_turns: null });

      await answerIn(place, 500);

      expect(await db.database.readSignals(NOW)).toMatchObject({ slow_turns: 21 });
    });

    it('counts the messages that failed lately', async () => {
      const place = await openConversation();
      await failMessage(place, ago(30));
      await failMessage(place, ago(9 * 60));
      await failMessage(place, ago(11 * 60));

      expect(await db.database.readSignals(NOW)).toMatchObject({ failed_messages: 2 });
    });

    it('gives the share of the connections in use', async () => {
      const { rows } = await db.owner.query<{ limit: number }>(
        "SELECT current_setting('max_connections')::int AS limit",
      );
      const { database_connections: share } = await db.database.readSignals(NOW);

      // At least the three of this test, that are open.
      expect(share).toBeGreaterThanOrEqual(3 / (rows[0]?.limit ?? 0));
      expect(share).toBeLessThanOrEqual(1);
    });

    it('compares what an order costs with the week before', async () => {
      const order = async (createdAt: Date, tokens: number, answers: number) => {
        const { restaurantId } = await createRestaurant(db.owner);
        const { orderId } = await db.database.withRestaurant(restaurantId, createOrder);
        const { rows } = await db.owner.query<{ conversation_id: string }>(
          'UPDATE orders SET created_at = $2 WHERE id = $1 RETURNING conversation_id',
          [orderId, createdAt],
        );
        for (let answer = 0; answer < answers; answer += 1) {
          await db.owner.query(
            `INSERT INTO messages (restaurant_id, conversation_id, author, kind, text, tokens, created_at)
             VALUES ($1, $2, 'bot', 'text', 'Hola', $3, $4)`,
            [restaurantId, rows[0]?.conversation_id, tokens / answers, createdAt],
          );
        }
      };
      for (let count = 0; count < 19; count += 1) {
        await order(ago(10 * DAY), 1_000, 4);
        await order(ago(3 * DAY), 1_500, 5);
      }
      expect(await db.database.readWeeklySignals(NOW)).toEqual({
        tokens_per_order: null,
        messages_per_order: null,
      });

      await order(ago(10 * DAY), 1_000, 4);
      await order(ago(3 * DAY), 1_500, 5);

      const growth = await db.database.readWeeklySignals(NOW);
      expect(growth.tokens_per_order).toBeCloseTo(0.5);
      expect(growth.messages_per_order).toBeCloseTo(0.25);
    });
  });

  describe('SignalWatch', () => {
    const watchOn = (database: Database) => {
      const clock = new FakeClock(NOW);
      const tally = new CallTally(clock);
      const channel = new FakeOpsChannel();
      const { logger, records } = recordingLogger();
      const watch = new SignalWatch(database, tally, channel, clock, logger, {
        NODE_ENV: 'test',
        PORT: 3000,
        LOG_LEVEL: 'info',
      });
      const texts = () => channel.notices.requests.splice(0).map(({ text }) => text);
      return { clock, tally, channel, records, watch, texts };
    };

    it('tells a person when something passes its limit, and when it ends', async () => {
      const { clock, tally, watch, texts, records } = watchOn(db.database);
      const place = await openConversation();
      await watch.look();
      expect(texts()).toEqual([]);

      await failMessage(place, NOW);
      await waitSince(place, ago(40));
      for (let call = 0; call < 10; call += 1) {
        tally.record(call > 1);
      }
      await watch.look();
      expect(texts().sort()).toEqual([
        '🔴 Closy Delivery: Falla el 20 % de las llamadas al modelo o al transcriptor (límite: 10 %).',
        '🔴 Closy Delivery: Mensajes que no le llegaron al cliente: 1.',
      ]);
      expect(records.filter(({ level }) => level === 'error')).toMatchObject([
        { signal: 'failed_messages', status: 'started', value: 1 },
        { signal: 'model_errors', status: 'started', value: 0.2 },
      ]);

      clock.advance(2 * 60_000);
      await watch.look();
      expect(texts()).toEqual([
        '🔴 Closy Delivery: Un cliente lleva 160 s esperando turno (límite: 30 s).',
      ]);

      await waitSince(place, null);
      clock.advance(10 * 60_000);
      await watch.look();
      expect(texts().sort()).toEqual([
        '🟢 Closy Delivery, ya pasó: El modelo y el transcriptor vuelven a responder.',
        '🟢 Closy Delivery, ya pasó: Los turnos vuelven a tomarse a tiempo.',
        '🟢 Closy Delivery, ya pasó: No hay más mensajes sin entregar.',
      ]);
    });

    it('insists if the notice did not arrive, and says it in the logs', async () => {
      const { watch, texts, channel, records } = watchOn(db.database);
      await failMessage(await openConversation(), NOW);
      channel.notices.failNext({ reason: 'unavailable' });

      await watch.look();
      expect(records.at(-1)).toMatchObject({ level: 'error', reason: 'unavailable' });
      await watch.look();
      await watch.look();

      expect(texts()).toHaveLength(2);
    });

    it('says that Postgres does not answer, and does not take it as the end of the rest', async () => {
      const unreachable = new Database('postgresql://closy_app:closy@127.0.0.1:1/closy');
      const { clock, watch, texts } = watchOn(unreachable);

      await watch.look();
      expect(texts()).toEqual([]);
      clock.advance(2 * 60_000);
      await watch.look();

      expect(texts()).toEqual([
        '🔴 Closy Delivery: Postgres no responde: el bot no puede atender.',
      ]);
      await unreachable.onApplicationShutdown();
    });
  });
});
