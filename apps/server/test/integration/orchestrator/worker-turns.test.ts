import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { TurnDispatcher } from '../../../src/modules/orchestrator/turn-dispatcher.js';
import { DATA_NOTICE } from '../../../src/modules/orchestrator/turn-texts.js';
import { Watchdog } from '../../../src/modules/orchestrator/watchdog.js';
import { SystemClock } from '../../../src/platform/clock/clock.js';
import type { AppConfig } from '../../../src/platform/config/app-config.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import {
  Chat,
  createOpenRestaurant,
  createOrchestrator,
  type Orchestrator,
} from './turn-fixtures.js';

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error('No ocurrió a tiempo');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function freePort(): Promise<string> {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port.toString();
}

describe('the turns in the worker', () => {
  const clock = new SystemClock();
  let db: TestDatabase;
  let worker: Orchestrator;
  let restaurantId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
    ({ restaurantId } = await createOpenRestaurant(db));
    worker = createOrchestrator(db, clock);
  });

  afterAll(async () => {
    await db.drop();
  });

  /** With its turn ready: the wait for more messages is not what these tests are about. */
  const waiting = async () => {
    const chat = new Chat(db, clock, restaurantId);
    await chat.write();
    await db.owner.query('UPDATE conversations SET turn_ready_at = turn_pending_since');
    return chat;
  };
  const hasAnswer = async (chat: Chat) => (await chat.answers()).length === 1;

  describe('TurnDispatcher', () => {
    let dispatcher: TurnDispatcher;
    let release: () => void;
    let held: number;

    const create = (config: Partial<AppConfig> = { DATABASE_URL: db.appUrl }) => {
      dispatcher = new TurnDispatcher(
        worker.queue,
        worker.runner,
        worker.logger,
        config as AppConfig,
      );
    };

    beforeEach(() => {
      held = 0;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const respond = worker.agent.respond.bind(worker.agent);
      worker.agent.respond = async (turn) => {
        held += 1;
        await gate;
        return respond(turn);
      };
      create();
    });

    afterEach(async () => {
      release();
      await dispatcher.onModuleDestroy();
    });

    it('T-04: runs several at once, up to the limit of the restaurant', async () => {
      await db.owner.query('UPDATE restaurants SET max_concurrent_turns = 2');
      const chats = [await waiting(), await waiting(), await waiting()];
      dispatcher.onApplicationBootstrap();
      await until(() => held === 2);
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(held).toBe(2);
      release();

      await until(async () => (await Promise.all(chats.map(hasAnswer))).every(Boolean));
    });

    it('when it stops, it ends the turn it has and takes nothing else', async () => {
      const running = await waiting();
      dispatcher.onApplicationBootstrap();
      await until(() => held === 1);

      let ended = false;
      const stopped = dispatcher.onModuleDestroy().then(() => (ended = true));
      const late = await waiting();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(ended).toBe(false);
      release();
      await stopped;

      expect(await running.answers()).toHaveLength(1);
      expect(await late.answers()).toEqual([]);
      expect(await late.conversation()).toMatchObject({ leaseId: null, attempts: 0 });
    });

    it('goes on after a turn that it could not even give back', async () => {
      const giveBack = worker.queue.giveBack.bind(worker.queue);
      worker.queue.giveBack = () => Promise.reject(new Error('Postgres se fue'));
      worker.agent.respond = () => Promise.reject(new Error('Falla con Hola'));
      const broken = await waiting();
      dispatcher.onApplicationBootstrap();
      await until(() =>
        worker.records.some(({ message }) => message.includes('hasta que venza su reserva')),
      );
      worker.queue.giveBack = giveBack;
      delete (worker.agent as Partial<typeof worker.agent>).respond;
      const next = await waiting();

      await until(() => hasAnswer(next));
      expect((await broken.conversation()).leaseId).not.toBeNull();
      expect(JSON.stringify(worker.records)).not.toContain('Hola');
    });

    it('does nothing without a database', async () => {
      create({});
      const chat = await waiting();
      dispatcher.onApplicationBootstrap();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(await chat.conversation()).toMatchObject({ leaseId: null, attempts: 0 });
      expect(worker.records).toEqual([]);
    });
  });

  describe('Watchdog', () => {
    it('releases every expired turn and closes every idle conversation, also if one fails', async () => {
      const [first, second] = [await waiting(), await waiting()];
      await worker.queue.claim();
      await worker.queue.claim();
      await db.owner.query('UPDATE conversations SET turn_lease_expires_at = now()');
      const idle = [new Chat(db, clock, restaurantId), new Chat(db, clock, restaurantId)];
      for (const chat of idle) {
        await chat.write();
      }
      await db.owner.query(
        `UPDATE messages m SET created_at = now() - interval '2 days' FROM conversations c
         WHERE c.id = m.conversation_id AND c.turn_lease_id IS NULL`,
      );
      await db.owner.query(
        `UPDATE conversations SET created_at = now() - interval '2 days', turn_pending_since = NULL,
           turn_ready_at = NULL WHERE turn_lease_id IS NULL`,
      );
      const releaseExpired = worker.queue.releaseExpired.bind(worker.queue);
      let calls = 0;
      worker.queue.releaseExpired = () => {
        calls += 1;
        // The last look fails: what comes after it does not depend on it.
        return calls === 3 ? Promise.reject(new Error('Postgres se fue')) : releaseExpired();
      };
      const watchdog = new Watchdog(worker.queue, worker.logger, {
        DATABASE_URL: db.appUrl,
      } as AppConfig);
      watchdog.onApplicationBootstrap();
      await until(async () => (await idle[1]?.conversation())?.closedAt !== null);
      await watchdog.onModuleDestroy();

      for (const chat of [first, second]) {
        expect(await chat.conversation()).toMatchObject({ leaseId: null, attempts: 1 });
        expect((await chat.conversation()).pendingSince).not.toBeNull();
      }
      expect((await idle[0]?.conversation())?.closedAt).not.toBeNull();
    });
  });

  describe('the worker process', () => {
    let child: ChildProcess | undefined;

    afterEach(async () => {
      if (child?.exitCode === null && child.signalCode === null) {
        const exit = once(child, 'close');
        child.kill('SIGKILL');
        await exit;
      }
    });

    it('answers what the webhook left, and stops cleanly', async () => {
      const entry = fileURLToPath(new URL('../../../dist/main.worker.js', import.meta.url));
      const chat = await waiting();
      const started = spawn(process.execPath, [entry], {
        env: { NODE_ENV: 'development', PORT: await freePort(), DATABASE_URL: db.appUrl },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child = started;
      let output = '';
      started.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
      started.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

      await until(() => hasAnswer(chat));

      expect(await chat.answers()).toEqual([`${DATA_NOTICE}\n\nRespuesta de prueba`]);
      const exit = once(started, 'close');
      started.kill('SIGTERM');
      expect((await exit)[0]).toBe(0);
      expect(output).toContain('Turno cerrado');
    });
  });
});
