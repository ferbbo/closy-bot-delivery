import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { RestaurantContext } from '../../src/platform/database/database.js';
import { createConversation, createRestaurant } from './support/fixtures.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

const NOW = new Date('2026-12-26T18:00:00.000Z');
const secondsFromNow = (seconds: number) => new Date(NOW.getTime() + seconds * 1_000);

describe('what happens before the restaurant is known (D-20)', () => {
  let db: TestDatabase;
  let first: Awaited<ReturnType<typeof createRestaurant>>;
  let second: Awaited<ReturnType<typeof createRestaurant>>;
  let nextPhone = 573_000_000_100;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
    first = await createRestaurant(db.owner);
    second = await createRestaurant(db.owner, { maxConcurrentTurns: 1 });
  });

  afterAll(async () => {
    await db.drop();
  });

  function conversationIn(
    restaurantId: string,
    turn: { pendingSince?: Date; readyAt?: Date; leaseExpiresAt?: Date } = {},
  ): Promise<string> {
    return db.database.withRestaurant(restaurantId, async (context) => {
      const { conversationId } = await createConversation(context, (nextPhone++).toString());
      await context.tx.conversation.update({
        where: { id: conversationId },
        data: {
          turnPendingSince: turn.pendingSince ?? null,
          turnReadyAt: turn.readyAt ?? turn.pendingSince ?? null,
          turnLeaseId: turn.leaseExpiresAt ? randomUUID() : null,
          turnLeaseExpiresAt: turn.leaseExpiresAt ?? null,
        },
      });
      return conversationId;
    });
  }

  /** Stands in for the reservation of the orchestrator. */
  async function lease({ tx, restaurantId }: RestaurantContext, conversationId: string) {
    const { count } = await tx.conversation.updateMany({
      where: { id: conversationId },
      data: { turnLeaseId: randomUUID(), turnLeaseExpiresAt: secondsFromNow(60) },
    });
    expect(count).toBe(1);
    return { restaurantId, conversationId };
  }

  const claimTurn = (maxConcurrentTurns = 8) =>
    db.database.claimPendingTurn({ now: NOW, maxConcurrentTurns }, lease);

  it('has Postgres cut off a connection that waits or stays idle in a transaction', async () => {
    const settings = await db.database.withRestaurant(
      first.restaurantId,
      ({ tx }) => tx.$queryRaw`
        SELECT name, setting FROM pg_settings
        WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout')
        ORDER BY name`,
    );

    expect(settings).toEqual([
      { name: 'idle_in_transaction_session_timeout', setting: '10000' },
      { name: 'lock_timeout', setting: '2000' },
      { name: 'statement_timeout', setting: '5000' },
    ]);
  });

  describe('webhook', () => {
    it('finds the restaurant by the number that received the message', async () => {
      expect(await db.database.findRestaurantByPhoneNumberId(second.phoneNumberId)).toBe(
        second.restaurantId,
      );
    });

    it('finds nothing for an unknown number', async () => {
      expect(await db.database.findRestaurantByPhoneNumberId('unknown')).toBeUndefined();
    });
  });

  describe('sign-in', () => {
    it('finds the account, whatever the case and the spaces around', async () => {
      expect(
        await db.database.findStaffUserByUsername(` ${first.username.toUpperCase()} `),
      ).toEqual({ restaurantId: first.restaurantId, staffUserId: first.staffUserId });
    });

    it('finds nothing for an unknown or inactive account', async () => {
      await db.owner.query('UPDATE staff_users SET active = false WHERE id = $1', [
        first.staffUserId,
      ]);

      expect(await db.database.findStaffUserByUsername(first.username)).toBeUndefined();
      expect(await db.database.findStaffUserByUsername('unknown')).toBeUndefined();
    });
  });

  describe('pending turns', () => {
    it('takes the oldest ready conversation and works as its restaurant', async () => {
      await conversationIn(first.restaurantId, { pendingSince: secondsFromNow(-5) });
      const oldest = await conversationIn(second.restaurantId, {
        pendingSince: secondsFromNow(-9),
      });
      const visible = await db.database.claimPendingTurn(
        { now: NOW, maxConcurrentTurns: 8 },
        async ({ tx, restaurantId }, conversationId) => ({
          restaurantId,
          conversationId,
          restaurants: await tx.restaurant.findMany({ select: { id: true } }),
        }),
      );

      expect(visible).toEqual({
        restaurantId: second.restaurantId,
        conversationId: oldest,
        restaurants: [{ id: second.restaurantId }],
      });
    });

    it('takes nothing that is not pending, not ready yet or already leased', async () => {
      await conversationIn(first.restaurantId);
      await conversationIn(first.restaurantId, {
        pendingSince: secondsFromNow(-1),
        readyAt: secondsFromNow(0.001),
      });
      await conversationIn(first.restaurantId, {
        pendingSince: secondsFromNow(-90),
        leaseExpiresAt: secondsFromNow(-30),
      });

      expect(await claimTurn()).toBeUndefined();
    });

    it('takes a conversation at the exact moment it is ready', async () => {
      const conversationId = await conversationIn(first.restaurantId, {
        pendingSince: secondsFromNow(-3),
        readyAt: NOW,
      });

      expect(await claimTurn()).toMatchObject({ conversationId });
    });

    it('gives each conversation to a single worker, and never waits for a busy one', async () => {
      const conversations = await Promise.all(
        [-3, -2, -1].map((seconds) =>
          conversationIn(first.restaurantId, { pendingSince: secondsFromNow(seconds) }),
        ),
      );
      await db.owner.query('BEGIN');
      await db.owner.query('SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE', [
        conversations[0],
      ]);
      const claims = await Promise.all([claimTurn(), claimTurn(), claimTurn()]);
      await db.owner.query('ROLLBACK');

      const claimed = claims.flatMap((claim) => (claim ? [claim.conversationId] : []));
      expect(claimed.sort()).toEqual(conversations.slice(1).sort());
    });

    it('respects both limits, also when several workers claim at once', async () => {
      for (let index = 0; index < 4; index++) {
        await conversationIn(first.restaurantId, { pendingSince: secondsFromNow(-1) });
        await conversationIn(second.restaurantId, { pendingSince: secondsFromNow(-9) });
      }
      const claims = await Promise.all(Array.from({ length: 6 }, () => claimTurn(3)));

      const restaurants = claims.flatMap((claim) => (claim ? [claim.restaurantId] : []));
      expect(restaurants.sort()).toEqual(
        [first.restaurantId, first.restaurantId, second.restaurantId].sort(),
      );
    });

    it('does not wait forever for a worker that died while claiming', async () => {
      const conversationId = await conversationIn(first.restaurantId, { pendingSince: NOW });
      await db.owner.query('BEGIN');
      await db.owner.query('SELECT 1 FROM lock_next_pending_turn($1, 8)', [NOW]);
      // More claims than connections in the pool: none may keep one.
      const claims = await Promise.allSettled(Array.from({ length: 12 }, () => claimTurn()));
      const others = await db.database.withRestaurant(first.restaurantId, ({ tx }) =>
        tx.conversation.count(),
      );
      await db.owner.query('ROLLBACK');

      expect(claims.map((claim) => claim.status)).toEqual(
        Array.from({ length: 12 }, () => 'rejected'),
      );
      expect(others).toBe(1);
      expect(await claimTurn()).toMatchObject({ conversationId });
    });

    it('leaves the conversation free when the work fails', async () => {
      const conversationId = await conversationIn(first.restaurantId, { pendingSince: NOW });

      await expect(
        db.database.claimPendingTurn({ now: NOW, maxConcurrentTurns: 8 }, async (context, id) => {
          await lease(context, id);
          throw new Error('worker down');
        }),
      ).rejects.toThrow('worker down');
      expect(await claimTurn()).toMatchObject({ conversationId });
    });
  });

  it('gives the watchdog only the conversations with an expired lease', async () => {
    const expired = await conversationIn(first.restaurantId, { leaseExpiresAt: NOW });
    await conversationIn(second.restaurantId, { leaseExpiresAt: secondsFromNow(0.001) });
    const release = () =>
      db.database.claimExpiredTurn(NOW, async ({ tx, restaurantId }, conversationId) => {
        await tx.conversation.update({
          where: { id: conversationId },
          data: { turnLeaseId: null, turnLeaseExpiresAt: null },
        });
        return { restaurantId, conversationId };
      });

    expect(await release()).toEqual({
      restaurantId: first.restaurantId,
      conversationId: expired,
    });
    expect(await release()).toBeUndefined();
  });

  describe('idle conversations', () => {
    it('gives the watchdog only the ones that can be closed, and works as their restaurant', async () => {
      const idle = await conversationIn(second.restaurantId);
      await conversationIn(first.restaurantId, { pendingSince: secondsFromNow(-1) });
      await conversationIn(first.restaurantId, { leaseExpiresAt: secondsFromNow(60) });
      await db.owner.query('UPDATE conversations SET created_at = $1', [secondsFromNow(-10)]);
      const close = (idleSince: Date) =>
        db.database.claimIdleConversation(
          idleSince,
          async ({ tx, restaurantId }, conversationId) => {
            const { count } = await tx.conversation.updateMany({ data: { closedAt: NOW } });
            return { restaurantId, conversationId, count };
          },
        );

      expect(await close(secondsFromNow(-10.001))).toBeUndefined();
      expect(await close(secondsFromNow(-10))).toEqual({
        restaurantId: second.restaurantId,
        conversationId: idle,
        count: 1,
      });
      expect(await close(NOW)).toBeUndefined();
    });

    it('does not wait for a conversation that somebody is using', async () => {
      const conversationId = await conversationIn(first.restaurantId);
      await db.owner.query('UPDATE conversations SET created_at = $1', [NOW]);
      await db.owner.query('BEGIN');
      await db.owner.query('SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE', [
        conversationId,
      ]);
      const claimed = await db.database.claimIdleConversation(NOW, (_context, id) =>
        Promise.resolve(id),
      );
      await db.owner.query('ROLLBACK');

      expect(claimed).toBeUndefined();
    });
  });

  describe('outbox', () => {
    function enqueue(
      restaurantId: string,
      conversationId: string,
      nextAttemptAt: Date,
    ): Promise<string> {
      return db.database.withRestaurant(restaurantId, async ({ tx }) => {
        const { id } = await tx.outboxMessage.create({
          data: {
            restaurantId,
            conversationId,
            text: 'Hola',
            idempotencyKey: randomUUID(),
            nextAttemptAt,
          },
        });
        return id;
      });
    }

    /** Stands in for the outbox sender: marks the message as failed for good. */
    const claimMessage = () =>
      db.database.claimOutboxMessage(NOW, async ({ tx, restaurantId }, messageId) => {
        await tx.outboxMessage.update({ where: { id: messageId }, data: { status: 'failed' } });
        return { restaurantId, messageId };
      });

    it('keeps the order of a conversation and does not hold back the others', async () => {
      const waiting = await conversationIn(first.restaurantId);
      const ready = await conversationIn(second.restaurantId);
      await enqueue(first.restaurantId, waiting, secondsFromNow(10));
      await enqueue(first.restaurantId, waiting, secondsFromNow(-10));
      const one = await enqueue(second.restaurantId, ready, secondsFromNow(-1));
      const two = await enqueue(second.restaurantId, ready, secondsFromNow(-5));

      expect(await claimMessage()).toEqual({
        restaurantId: second.restaurantId,
        messageId: one,
      });
      expect(await claimMessage()).toEqual({
        restaurantId: second.restaurantId,
        messageId: two,
      });
      expect(await claimMessage()).toBeUndefined();
    });

    it('does not wait for a message that another sender is holding', async () => {
      const [busy, free] = await Promise.all([
        conversationIn(first.restaurantId),
        conversationIn(first.restaurantId),
      ]);
      const held = await enqueue(first.restaurantId, busy, secondsFromNow(-5));
      const messageId = await enqueue(first.restaurantId, free, secondsFromNow(-1));
      await db.owner.query('BEGIN');
      await db.owner.query('SELECT 1 FROM outbox_messages WHERE id = $1 FOR UPDATE', [held]);
      const claim = await Promise.race([
        claimMessage(),
        new Promise((resolve) => setTimeout(resolve, 2_000, 'waited')),
      ]);
      await db.owner.query('ROLLBACK');

      expect(claim).toEqual({ restaurantId: first.restaurantId, messageId });
    });

    it('gives each message to a single sender', async () => {
      const conversationId = await conversationIn(first.restaurantId);
      const messageId = await enqueue(first.restaurantId, conversationId, NOW);
      const claims = await Promise.all([claimMessage(), claimMessage(), claimMessage()]);

      expect(claims.filter(Boolean)).toEqual([{ restaurantId: first.restaurantId, messageId }]);
    });
  });
});
