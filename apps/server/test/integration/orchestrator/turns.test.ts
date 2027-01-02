import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { NO_CHANGES } from '../../../src/modules/agent/agent.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { CONVERSATION_IDLE_LIMIT_MS, TURN_LEASE_MS } from '../../../src/platform/config/limits.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import {
  Chat,
  claimOne,
  createOpenRestaurant,
  createOrchestrator,
  NOW,
  type Orchestrator,
  waitingChat,
} from './turn-fixtures.js';

const HANDOVER = 'Te va a atender una persona del restaurante por este mismo chat.';

describe('turns', () => {
  let db: TestDatabase;
  let clock: FakeClock;
  let worker: Orchestrator;
  let restaurantId: string;
  let staffUserId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
    await db.owner.query('UPDATE system_settings SET max_concurrent_turns = 8');
    clock = new FakeClock(NOW);
    worker = createOrchestrator(db, clock);
    ({ restaurantId, staffUserId } = await createOpenRestaurant(db));
  });

  afterAll(async () => {
    await db.drop();
  });

  const waiting = (content?: string) => waitingChat(db, clock, restaurantId, content);
  const inRestaurant = <T>(work: Parameters<typeof db.database.withRestaurant<T>>[1]) =>
    db.database.withRestaurant(restaurantId, work);
  const runNext = async () => {
    await worker.runner.run(await claimOne(worker));
  };

  describe('T-03: messages in a row', () => {
    it('three with less than 3 seconds between them get a single answer', async () => {
      const chat = new Chat(db, clock, restaurantId);
      await chat.write('Quiero');
      await chat.readDataNotice();
      clock.advance(2_000);
      await chat.write('dos hamburguesas');
      clock.advance(2_000);
      await chat.write('sin cebolla');
      clock.advance(2_999);
      expect(await worker.queue.claim()).toBeUndefined();

      clock.advance(1);
      await runNext();

      expect(worker.agent.turns.map(({ messages }) => messages)).toEqual([
        ['Quiero', 'dos hamburguesas', 'sin cebolla'],
      ]);
      expect(await chat.answers()).toEqual(['Respuesta de prueba']);
      clock.advance(60_000);
      expect(await worker.queue.claim()).toBeUndefined();
    });

    it('a continuous burst is attended after 10 seconds, and what follows, apart', async () => {
      const chat = new Chat(db, clock, restaurantId);
      for (let second = 0; second < 10; second += 1) {
        await chat.write(second.toString());
        expect(await worker.queue.claim()).toBeUndefined();
        clock.advance(1_000);
      }
      worker.agent.duringNext(async () => {
        await chat.write('10');
        clock.advance(1_000);
        await chat.write('11');
      });
      await runNext();
      // The wait of what follows is its own: it is not measured from the first burst.
      clock.advance(2_999);
      expect(await worker.queue.claim()).toBeUndefined();
      clock.advance(1);
      await runNext();

      expect(worker.agent.turns.map(({ messages }) => messages)).toEqual([
        ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
        ['10', '11'],
      ]);
      expect(await chat.answers()).toHaveLength(2);
    });

    it('one that arrives just after the lease is answered once, and the turn it left is quiet', async () => {
      const chat = await waiting('Quiero');
      const turn = await claimOne(worker);
      await chat.write('dos hamburguesas');
      await worker.runner.run(turn);
      clock.advance(3_000);
      await runNext();

      expect(worker.agent.turns.map(({ messages }) => messages)).toEqual([
        ['Quiero', 'dos hamburguesas'],
      ]);
      expect(await chat.answers()).toHaveLength(1);
      expect(await chat.conversation()).toMatchObject({
        ...{ turnCount: 1, attempts: 0, leaseId: null, pendingSince: null },
      });
    });
  });

  describe('T-04: several workers', () => {
    it('do not take the same conversation', async () => {
      const chat = await waiting();
      const claims = await Promise.all(Array.from({ length: 6 }, () => worker.queue.claim()));

      const turns = claims.filter((turn) => turn !== undefined);
      expect(turns).toHaveLength(1);
      expect(await chat.conversation()).toMatchObject({
        leaseId: turns[0]?.turnId,
        leaseExpiresAt: new Date(clock.now().getTime() + TURN_LEASE_MS),
        pendingSince: null,
        readyAt: null,
        attempts: 1,
      });
    });

    it('two conversations go on at once: one does not wait for the other', async () => {
      const slow = await waiting('lenta');
      const other = createOrchestrator(db, clock);
      worker.agent.duringNext(async () => {
        const fast = await waiting('rápida');
        await other.runner.run(await claimOne(other));
        expect(await fast.answers()).toHaveLength(1);
        expect(await slow.answers()).toHaveLength(0);
      });
      await runNext();

      expect(await slow.answers()).toHaveLength(1);
    });
  });

  describe('T-05: a worker that dies in the middle', () => {
    it('leaves nothing; another one takes over, and the result happens once', async () => {
      const chat = await waiting('Quiero una hamburguesa');
      const lost = await claimOne(worker);
      const before = await chat.messages();
      clock.advance(TURN_LEASE_MS - 1);
      expect(await worker.queue.releaseExpired()).toBe(false);
      expect(await worker.queue.claim()).toBeUndefined();

      clock.advance(1);
      expect(await worker.queue.releaseExpired()).toBe(true);
      expect(await worker.queue.releaseExpired()).toBe(false);
      expect(await chat.messages()).toEqual(before);
      expect(await chat.conversation()).toMatchObject({
        leaseId: null,
        pendingSince: new Date(clock.now().getTime() - TURN_LEASE_MS),
        readyAt: clock.now(),
      });
      const taken = await claimOne(worker);
      expect(taken).toMatchObject({ attempt: 2 });
      expect(taken.turnId).not.toBe(lost.turnId);
      await worker.runner.run(taken);

      expect(await chat.answers()).toEqual(['Respuesta de prueba']);
      expect(await chat.messages()).toMatchObject([
        { author: 'customer', turnId: taken.turnId },
        { author: 'bot', turnId: taken.turnId },
      ]);
      expect(await chat.conversation()).toMatchObject({ attempts: 0, turnCount: 1 });
    });

    it('after three that died, a person takes the conversation, with a single notice', async () => {
      const chat = await waiting();
      for (const attempt of [1, 2, 3]) {
        expect((await claimOne(worker)).attempt).toBe(attempt);
        clock.advance(TURN_LEASE_MS);
        await worker.queue.releaseExpired();
      }

      expect(await chat.answers()).toEqual([HANDOVER]);
      expect(await chat.conversation()).toMatchObject({
        mode: 'human',
        reason: 'system_failure',
        leaseId: null,
        pendingSince: null,
      });
    });
  });

  describe('T-06: a worker without its lease', () => {
    it('cannot close once it expired, even if nobody took it yet', async () => {
      const chat = await waiting();
      const turn = await claimOne(worker);
      const before = await chat.messages();
      clock.advance(TURN_LEASE_MS);
      const closed = await worker.closer.close(turn, {
        messageIds: before.map(({ id }) => id),
        images: [],
        notes: [],
        outcome: {
          outcome: 'finished',
          ending: { kind: 'reply', text: 'Tarde' },
          changes: NO_CHANGES,
          stalled: false,
          tokens: 0,
          outputTokens: 0,
        },
      });

      expect(closed).toBe('lost');
      expect(await chat.messages()).toEqual(before);
      expect(worker.effects.turns).toEqual([]);
      expect(await chat.conversation()).toMatchObject({ turnCount: 0, leaseId: turn.turnId });
    });

    it('writes nothing over the turn of the one that has it now', async () => {
      const chat = await waiting();
      const slow = await claimOne(worker);
      const other = createOrchestrator(db, clock);
      worker.agent.duringNext(async () => {
        clock.advance(TURN_LEASE_MS);
        await other.queue.releaseExpired();
        const now = await claimOne(other);
        expect(await worker.closer.closeQuietly(slow)).toBe('lost');
        await worker.queue.giveBack(slow, { tokens: 900, outputTokens: 100 });
        expect((await chat.conversation()).leaseId).toBe(now.turnId);
        await other.runner.run(now);
      });
      await worker.runner.run(slow);

      expect(await chat.answers()).toEqual(['Respuesta de prueba']);
      expect(await chat.conversation()).toMatchObject({
        ...{ mode: 'bot', turnCount: 1, tokenCount: 0, pendingSince: null },
      });
      expect(worker.records.map(({ message }) => message)).toContain(
        'Un turno perdió su reserva: no escribió nada',
      );
      expect(await chat.usage()).toMatchObject([{ input: 800, output: 100 }]);
    });

    it('is quiet if a person took the conversation meanwhile, but what it spent counts', async () => {
      const chat = await waiting();
      worker.agent.finishNext({ tokens: 300, outputTokens: 40 });
      worker.agent.duringNext(async ({ conversationId }) => {
        await inRestaurant((context) =>
          worker.escalation.take(context, { conversationId, staffUserId }),
        );
      });
      await runNext();

      expect(await chat.answers()).toEqual([]);
      expect(await chat.conversation()).toMatchObject({ mode: 'human', pendingSince: null });
      expect(await chat.usage()).toMatchObject([{ input: 260, output: 40 }]);
    });

    it('does not even ask the agent if a person took it before it began', async () => {
      const chat = await waiting();
      const turn = await claimOne(worker);
      await inRestaurant((context) =>
        worker.escalation.take(context, { conversationId: turn.conversationId, staffUserId }),
      );
      await worker.runner.run(turn);

      expect(worker.agent.turns).toEqual([]);
      expect(await chat.answers()).toEqual([]);
      expect(await chat.conversation()).toMatchObject({ mode: 'human', pendingSince: null });
    });
  });

  describe('T-07: a message that arrives during a turn', () => {
    it('is attended in the next one', async () => {
      const chat = await waiting('Una hamburguesa');
      worker.agent.duringNext(async () => {
        await chat.write('y unas papas');
      });
      await runNext();
      expect(await worker.queue.claim()).toBeUndefined();
      clock.advance(3_000);
      await runNext();

      expect(worker.agent.turns).toMatchObject([
        { messages: ['Una hamburguesa'], history: [] },
        {
          messages: ['y unas papas'],
          history: [
            { author: 'customer', text: 'Una hamburguesa' },
            { author: 'bot', text: 'Respuesta de prueba' },
          ],
        },
      ]);
      expect(await chat.answers()).toHaveLength(2);
    });

    it('is not lost if the turn fails: the next attempt answers everything', async () => {
      const chat = await waiting('Una hamburguesa');
      worker.agent.duringNext(async () => {
        clock.advance(1_000);
        await chat.write('y unas papas');
        throw new Error('falla');
      });
      const { pendingSince } = await claimOne(worker).then(async (turn) => {
        await worker.runner.run(turn);
        return turn;
      });
      // It keeps its place, and the wait of the newest message is longer than the one of the retry.
      expect(await chat.conversation()).toMatchObject({
        pendingSince,
        readyAt: new Date(clock.now().getTime() + 3_000),
      });
      clock.advance(3_000);
      await runNext();

      expect(worker.agent.turns.at(-1)?.messages).toEqual(['Una hamburguesa', 'y unas papas']);
      expect(await chat.answers()).toHaveLength(1);
    });
  });

  describe('T-08: a turn that fails', () => {
    const failNext = () => {
      worker.agent.duringNext(() => Promise.reject(new Error('Falla con Quiero una hamburguesa')));
    };

    it('is repeated after 2 and 10 seconds, and then a person gets a single notice', async () => {
      const chat = await waiting('Quiero una hamburguesa');
      for (const delay of [2_000, 10_000]) {
        failNext();
        await runNext();
        clock.advance(delay - 1);
        expect(await worker.queue.claim()).toBeUndefined();
        clock.advance(1);
      }
      expect(await chat.answers()).toEqual([]);
      failNext();
      await runNext();

      expect(await chat.answers()).toEqual([HANDOVER]);
      expect(await chat.conversation()).toMatchObject({
        mode: 'human',
        reason: 'system_failure',
        pendingSince: null,
        leaseId: null,
      });
      expect(worker.alerts.published.map(({ alert }) => alert.kind)).toEqual([
        'conversation_escalated',
      ]);
      clock.advance(60_000);
      expect(await worker.queue.claim()).toBeUndefined();
      expect(JSON.stringify(worker.records)).not.toContain('hamburguesa');
    });

    it('a success in between starts the count again', async () => {
      const chat = await waiting();
      failNext();
      await runNext();
      clock.advance(2_000);
      await runNext();
      await chat.write('Otra cosa');
      clock.advance(3_000);

      expect((await claimOne(worker)).attempt).toBe(1);
    });

    it('if the person gives it back without having written, the bot still answers', async () => {
      const chat = await waiting('Quiero una hamburguesa');
      for (const delay of [2_000, 10_000, 0]) {
        failNext();
        await runNext();
        clock.advance(delay);
      }
      const { id: conversationId } = await chat.conversation();
      await inRestaurant((context) =>
        worker.escalation.release(context, { conversationId, staffUserId }),
      );
      await runNext();

      expect(worker.agent.turns.at(-1)?.messages).toEqual(['Quiero una hamburguesa']);
      expect(await chat.answers()).toEqual([HANDOVER, 'Respuesta de prueba']);
    });

    it('what a failed attempt spent counts too', async () => {
      const chat = await waiting();
      worker.agent.finishNext({ tokens: 700, outputTokens: 50 });
      worker.effects.answerNext({ outcome: 'outdated' });
      await runNext();

      expect(await chat.conversation()).toMatchObject({ tokenCount: 700, turnCount: 0 });
      // Once: what the close had written was undone with it.
      expect(await chat.usage()).toMatchObject([{ input: 650, output: 50 }]);
    });
  });

  describe('how many turns run at once', () => {
    it('T-42: the peak of a restaurant does not stop the turns of another', async () => {
      const busy = await createOpenRestaurant(db, { maxConcurrentTurns: 2 });
      for (let index = 0; index < 5; index += 1) {
        await new Chat(db, clock, busy.restaurantId).write();
      }
      clock.advance(1_000);
      await waiting();

      const claims = await Promise.all(Array.from({ length: 5 }, () => worker.queue.claim()));

      const restaurants = claims.flatMap((turn) => turn?.restaurantId ?? []);
      expect(restaurants.sort()).toEqual(
        [busy.restaurantId, busy.restaurantId, restaurantId].sort(),
      );
    });

    it('P-08: the total is in the database, and changes without starting again', async () => {
      await waiting();
      await waiting();
      await waiting();
      await db.owner.query('UPDATE system_settings SET max_concurrent_turns = 1');
      const first = await claimOne(worker);
      expect(await worker.queue.claim()).toBeUndefined();

      await db.owner.query('UPDATE system_settings SET max_concurrent_turns = 2');
      await claimOne(worker);
      expect(await worker.queue.claim()).toBeUndefined();

      await worker.runner.run(first);
      await claimOne(worker);
    });

    it('P-08: only the owner may read or change it, and there is a single row', async () => {
      await expect(db.app.query('SELECT * FROM system_settings')).rejects.toThrow('permission');
      await expect(
        db.app.query('UPDATE system_settings SET max_concurrent_turns = 100'),
      ).rejects.toThrow('permission');
      await expect(db.owner.query('INSERT INTO system_settings DEFAULT VALUES')).rejects.toThrow(
        'system_settings_pkey',
      );
      await expect(
        db.owner.query('INSERT INTO system_settings (id) VALUES (false)'),
      ).rejects.toThrow('system_settings_single_row_check');
      await expect(
        db.owner.query('UPDATE system_settings SET max_concurrent_turns = 0'),
      ).rejects.toThrow('system_settings_limits_check');
    });

    it('P-08: without the row no turn runs, instead of running without a limit', async () => {
      await waiting();
      await db.owner.query('DELETE FROM system_settings');
      try {
        await expect(worker.queue.claim()).rejects.toThrow('system_settings');
      } finally {
        await db.owner.query('INSERT INTO system_settings DEFAULT VALUES');
      }
    });
  });

  describe('P-07: a conversation without activity', () => {
    const answered = async () => {
      const chat = await waiting();
      await runNext();
      return chat;
    };

    it('is closed a day after the last message, and the next one opens another', async () => {
      const chat = await answered();
      const { id } = await chat.conversation();
      clock.advance(CONVERSATION_IDLE_LIMIT_MS - 1);
      expect(await worker.queue.closeIdle()).toBe(false);
      clock.advance(1);
      expect(await worker.queue.closeIdle()).toBe(true);
      expect(await worker.queue.closeIdle()).toBe(false);
      expect(await chat.conversation()).toMatchObject({ id, closedAt: clock.now() });

      await chat.write('Hola otra vez');
      const another = await chat.conversation();
      expect(another).toMatchObject({ closedAt: null, turnCount: 0 });
      expect(another.id).not.toBe(id);
      clock.advance(3_000);
      await runNext();
      expect(worker.agent.turns.at(-1)).toMatchObject({
        conversationId: another.id,
        messages: ['Hola otra vez'],
        history: [],
      });
    });

    it.each(['pending_approval', 'confirmed', 'preparing', 'on_the_way'] as const)(
      'stays open while there is an order: %s',
      async (status) => {
        const chat = await answered();
        await chat.order(worker, status);
        clock.advance(2 * CONVERSATION_IDLE_LIMIT_MS);

        expect(await worker.queue.closeIdle()).toBe(false);
      },
    );

    it.each(['delivered', 'cancelled', 'rejected'] as const)(
      'is closed if its order ended: %s',
      async (status) => {
        const chat = await answered();
        await chat.order(worker, status);
        clock.advance(2 * CONVERSATION_IDLE_LIMIT_MS);

        expect(await worker.queue.closeIdle()).toBe(true);
      },
    );

    it('stays open with a person in charge, and with a turn waiting or running', async () => {
      const taken = await answered();
      const { id: conversationId } = await taken.conversation();
      await inRestaurant((context) =>
        worker.escalation.take(context, { conversationId, staffUserId }),
      );
      const [running, pending] = [await waiting(), await waiting()];
      await claimOne(worker);
      clock.advance(2 * CONVERSATION_IDLE_LIMIT_MS);

      expect(await worker.queue.closeIdle()).toBe(false);
      expect((await running.conversation()).leaseId).not.toBeNull();
      expect((await pending.conversation()).pendingSince).not.toBeNull();
    });

    it('stays open if the customer writes just when it was going to be closed', async () => {
      const chat = await answered();
      clock.advance(CONVERSATION_IDLE_LIMIT_MS);
      const { id } = await chat.conversation();
      // The message holds the conversation, still without confirming.
      await db.owner.query('BEGIN');
      await db.owner.query(
        'UPDATE conversations SET turn_pending_since = $2, turn_ready_at = $2 WHERE id = $1',
        [id, clock.now()],
      );
      expect(await worker.queue.closeIdle()).toBe(false);
      await db.owner.query('COMMIT');

      expect(await worker.queue.closeIdle()).toBe(false);
      expect((await chat.conversation()).closedAt).toBeNull();
    });
  });
});
