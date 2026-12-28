import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import type { LiveEvent } from '../../../../src/panel/api/live.js';
import { PostgresLiveAlerts } from '../../../../src/panel/live/postgres-live-alerts.js';
import { PANEL_ALERTS_CHANNEL } from '../../../../src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../../src/platform/alerts/postgres-panel-alerts.js';
import { describeLiveAlertsContract } from '../../../support/contracts/live-alerts-contract.js';
import { recordingLogger } from '../../../support/recording-logger.js';
import { createRestaurant } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

const FAST = { reconnectMs: 20, checkMs: 50, answerLimitMs: 500 };

const interrupt = async ({ owner }: TestDatabase) => {
  const { rowCount } = await owner.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = current_database() AND application_name = 'closy-live-alerts'`,
  );
  return rowCount;
};

describeLiveAlertsContract('PostgresLiveAlerts', async () => {
  const db = await createTestDatabase();
  const live = new PostgresLiveAlerts(db.appUrl, recordingLogger().logger, FAST);
  live.onApplicationBootstrap();
  const alerts = new PostgresPanelAlerts();
  return {
    live,
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    publish: (restaurantId, alert) =>
      db.database.withRestaurant(restaurantId, (context) => alerts.publish(context, alert)),
    interrupt: async () => {
      expect(await interrupt(db)).toBe(1);
    },
    close: async () => {
      await live.onModuleDestroy();
      await db.drop();
    },
  };
});

describe('PostgresLiveAlerts', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  const start = (url: string | undefined) => {
    const { logger, records } = recordingLogger();
    const live = new PostgresLiveAlerts(url, logger, FAST);
    const events: LiveEvent[] = [];
    live.listen(randomUUID(), (event) => events.push(event));
    live.onApplicationBootstrap();
    return { live, records, resyncs: () => events.filter(({ kind }) => kind === 'resync').length };
  };

  it('T-30: notices a connection that died without a word, and recovers', async () => {
    const proxy = await startProxy(db.appUrl);
    const { live, resyncs } = start(proxy.url);
    await until(() => resyncs() === 1);

    proxy.freeze();

    await until(() => resyncs() >= 2);
    await live.onModuleDestroy();
    await proxy.close();
  });

  it('keeps trying while Postgres is away, says it once, and says when it is back', async () => {
    const proxy = await startProxy(db.appUrl);
    const { live, records, resyncs } = start(proxy.url);
    await until(() => resyncs() === 1);

    proxy.refuse(true);
    await until(() => proxy.refused() >= 5);
    proxy.refuse(false);

    await until(() => resyncs() >= 2);
    await live.onModuleDestroy();
    await proxy.close();
    expect(records.map(({ level }) => level)).toEqual(['error', 'info']);
    expect(JSON.stringify(records)).not.toContain('closy_app');
  });

  it('asks to read everything when it receives something that it does not understand', async () => {
    const { live, records, resyncs } = start(db.appUrl);
    await until(() => resyncs() === 1);

    await db.owner.query('SELECT pg_notify($1, $2)', [PANEL_ALERTS_CHANNEL, '{"kind":"nueva"}']);
    await db.owner.query('SELECT pg_notify($1, $2)', [PANEL_ALERTS_CHANNEL, 'Calle 1 # 2-3']);

    await until(() => resyncs() === 3);
    await live.onModuleDestroy();
    expect(records).toHaveLength(2);
    expect(JSON.stringify(records)).not.toContain('Calle');
  });

  it('leaves no connection behind when it stops', async () => {
    const { live, resyncs } = start(db.appUrl);
    await until(() => resyncs() === 1);

    await live.onModuleDestroy();

    await until(async () => (await interrupt(db)) === 0);
  });

  it('waits in silence without a database', async () => {
    const { live, records, resyncs } = start(undefined);

    await live.onModuleDestroy();
    expect(resyncs()).toBe(0);
    expect(records).toEqual([]);
  });
});

/** Between the code and Postgres, to break the connection in ways that Postgres would not. */
async function startProxy(url: string) {
  const target = new URL(url);
  const sockets = new Set<Socket>();
  let refusing = false;
  let refusedCount = 0;
  const { createConnection } = await import('node:net');
  const server: Server = createServer((client) => {
    if (refusing) {
      refusedCount += 1;
      client.destroy();
      return;
    }
    const upstream = createConnection(Number(target.port || 5432), target.hostname);
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      sockets.add(from);
      from.on('error', () => to.destroy());
      from.on('close', () => to.destroy());
      from.pipe(to);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const through = new URL(url);
  through.hostname = '127.0.0.1';
  through.port = (server.address() as AddressInfo).port.toString();
  const drop = () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    sockets.clear();
  };
  return {
    url: through.toString(),
    /** The open connections stop carrying anything, and nobody is told. */
    freeze: () => {
      for (const socket of sockets) {
        socket.unpipe();
        socket.pause();
      }
    },
    refuse: (value: boolean) => {
      refusing = value;
      if (value) {
        drop();
      }
    },
    refused: () => refusedCount,
    close: async () => {
      drop();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error('No ocurrió a tiempo');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
