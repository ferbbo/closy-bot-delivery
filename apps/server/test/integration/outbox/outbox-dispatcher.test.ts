import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { OutboxDispatcher } from '../../../src/modules/outbox/outbox-dispatcher.js';
import { OutboxQueue } from '../../../src/modules/outbox/outbox-queue.js';
import { OutboxSender } from '../../../src/modules/outbox/outbox-sender.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { SystemClock } from '../../../src/platform/clock/clock.js';
import type { AppConfig } from '../../../src/platform/config/app-config.js';
import { OUTBOX_PARALLEL_SENDS } from '../../../src/platform/config/limits.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../../src/platform/logging/log-writer.js';
import { AccessTokenVault } from '../../../src/platform/whatsapp/access-token-vault.js';
import { FakeWhatsAppClient } from '../../../src/platform/whatsapp/fake-whatsapp-client.js';
import type { TextMessage } from '../../../src/platform/whatsapp/whatsapp-client.js';
import { FakeGraphApi } from '../../support/meta/fake-graph-api.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import {
  createChat,
  createSendingRestaurant,
  enqueueText,
  storedMessage,
} from './outbox-fixtures.js';

const KEY = 'encryption-key';

/** Holds every call until the test lets them go. */
class HeldClient extends FakeWhatsAppClient {
  readonly held: (() => void)[] = [];

  override async sendText(message: TextMessage) {
    await new Promise<void>((resolve) => this.held.push(resolve));
    return super.sendText(message);
  }

  release(): void {
    this.held.splice(0).forEach((resolve) => {
      resolve();
    });
  }
}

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

describe('the outbox sender in the worker', () => {
  const vault = new AccessTokenVault(KEY);
  const clock = new SystemClock();
  const outbox = new PostgresOutbox(new FakePanelAlerts(), clock);
  let db: TestDatabase;
  let restaurantId: string;
  let accessToken: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
    ({ restaurantId, accessToken } = await createSendingRestaurant(db, vault));
  });

  const enqueueInNewChat = async (text = 'Hola') =>
    enqueueText(db, outbox, await createChat(db, restaurantId), text);

  describe('OutboxDispatcher', () => {
    let logs: string[];
    let client: HeldClient;
    let queue: OutboxQueue;
    let dispatcher: OutboxDispatcher;

    const create = (config: Partial<AppConfig> = { DATABASE_URL: db.appUrl }) => {
      logs = [];
      const logger = new AppLogger(
        new LogWriter({
          clock,
          level: 'info',
          json: true,
          secrets: [],
          write: (line) => logs.push(line),
        }),
      );
      client = new HeldClient();
      queue = new OutboxQueue(db.database, new FakePanelAlerts(), clock);
      const sender = new OutboxSender(queue, client, vault, logger);
      dispatcher = new OutboxDispatcher(queue, sender, logger, config as AppConfig);
    };

    beforeEach(() => {
      create();
    });

    afterEach(async () => {
      const stopped = dispatcher.onModuleDestroy();
      const releasing = setInterval(() => {
        client.release();
      }, 10);
      await stopped;
      clearInterval(releasing);
    });

    it('sends to several customers at once, up to its limit', async () => {
      for (let index = 0; index < OUTBOX_PARALLEL_SENDS + 2; index += 1) {
        await enqueueInNewChat();
      }
      dispatcher.onApplicationBootstrap();

      await until(() => client.held.length === OUTBOX_PARALLEL_SENDS);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(client.held).toHaveLength(OUTBOX_PARALLEL_SENDS);

      client.release();
      await until(() => client.held.length === 2);
    });

    it('when it stops, it ends what it is sending and takes nothing else', async () => {
      const sending = await enqueueInNewChat();
      dispatcher.onApplicationBootstrap();
      await until(() => client.held.length === 1);

      let ended = false;
      const stopped = dispatcher.onModuleDestroy().then(() => (ended = true));
      const waiting = await enqueueInNewChat();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(ended).toBe(false);
      client.release();
      await stopped;

      expect((await storedMessage(db, sending)).status).toBe('sent');
      expect(await storedMessage(db, waiting)).toMatchObject({ status: 'pending', attempts: 0 });
    });

    it('goes on after an error in one message', async () => {
      client.sendText = () => Promise.reject(new Error('Falla inesperada con Hola'));
      const broken = await enqueueInNewChat();
      dispatcher.onApplicationBootstrap();
      await until(() => logs.length === 1);
      // The one of the class again.
      delete (client as Partial<HeldClient>).sendText;
      const next = await enqueueInNewChat();
      await until(() => client.held.length === 1);
      client.release();

      await until(async () => (await storedMessage(db, next)).status === 'sent');
      expect((await storedMessage(db, broken)).status).toBe('pending');
      expect(logs[0]).toContain('"level":"error"');
      expect(logs[0]).not.toContain('Hola');
    });

    it('does nothing without a database', async () => {
      create({});
      await enqueueInNewChat();
      dispatcher.onApplicationBootstrap();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(client.held).toEqual([]);
      expect(logs).toEqual([]);
    });
  });

  describe('the worker process', () => {
    let worker: ChildProcess | undefined;
    let output = '';

    const start = async (env: Record<string, string>) => {
      const port = await freePort();
      output = '';
      const entry = fileURLToPath(new URL('../../../dist/main.worker.js', import.meta.url));
      const child = spawn(process.execPath, [entry], {
        env: { NODE_ENV: 'development', PORT: port, DATABASE_URL: db.appUrl, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
      worker = child;
      return child;
    };

    const stop = async (child: ChildProcess) => {
      const exit = once(child, 'close');
      child.kill('SIGTERM');
      return (await exit)[0] as number | null;
    };

    afterEach(async () => {
      if (worker?.exitCode === null && worker.signalCode === null) {
        const exit = once(worker, 'close');
        worker.kill('SIGKILL');
        await exit;
      }
    });

    it('sends to Meta what others enqueue, and stops cleanly', async () => {
      const graph = new FakeGraphApi({ accessToken });
      const url = await graph.start();
      try {
        const child = await start({
          WHATSAPP_API_URL: url,
          WHATSAPP_API_VERSION: 'v24.0',
          CREDENTIALS_ENCRYPTION_KEY: KEY,
        });
        const id = await enqueueInNewChat('Tu pedido va en camino');

        await until(async () => (await storedMessage(db, id)).status === 'sent');

        expect(graph.sent).toMatchObject([{ text: 'Tu pedido va en camino' }]);
        expect((await storedMessage(db, id)).whatsappMessageId).toBe(graph.sent[0]?.id);
        expect(await stop(child)).toBe(0);
        expect(output).not.toContain('Tu pedido');
      } finally {
        await graph.stop();
      }
    });

    it('without the settings of WhatsApp it simulates the sending, and says so', async () => {
      await db.owner.query('UPDATE restaurants SET whatsapp_token_encrypted = NULL');
      const child = await start({});
      const id = await enqueueInNewChat();

      await until(async () => (await storedMessage(db, id)).status === 'sent');

      expect(output).toContain('los mensajes se simulan');
      expect(await stop(child)).toBe(0);
    });
  });
});
