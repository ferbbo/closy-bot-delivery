import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';

import { hashPassword } from '../../src/panel/access/passwords.js';
import { PostgresPanelAlerts } from '../../src/platform/alerts/postgres-panel-alerts.js';
import { createRestaurant } from './support/fixtures.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

const API = '../../dist/main.api.js';
const WORKER = '../../dist/main.worker.js';
const STUCK = './fixtures/stuck-process.mjs';
const FAILING = './fixtures/failing-process.mjs';

const PRODUCTION_SECRETS = {
  WHATSAPP_APP_SECRET: 'app-secret-value',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token-value',
  GROQ_API_KEY: 'groq-key-value',
  OPENROUTER_API_KEY: 'openrouter-key-value',
  BUCKET_ACCESS_KEY_ID: 'bucket-id-value',
  BUCKET_SECRET_ACCESS_KEY: 'bucket-key-value',
  SESSION_SECRET: 'session-secret-value',
  CREDENTIALS_ENCRYPTION_KEY: 'encryption-key-value',
  ALERTS_WEBHOOK_URL: 'https://chat.example.com/hooks/alerts-value',
};

const PRODUCTION_SERVICES = {
  WHATSAPP_API_URL: 'https://graph.example.com',
  WHATSAPP_API_VERSION: 'v1',
  AGENT_MODEL: 'agent',
  AGENT_FALLBACK_MODEL: 'fallback',
  TRANSCRIBER_MODEL: 'transcriber',
  INJECTION_GUARD_MODEL: 'guard',
  DECIDER_MODEL: 'decider',
  BUCKET_ENDPOINT: 'https://bucket.example.com',
  BUCKET_REGION: 'auto',
  BUCKET_NAME: 'closy',
};

interface RunningProcess {
  child: ChildProcess;
  output: () => string;
  exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

const running: RunningProcess[] = [];

function start(entry: string, env: Record<string, string>): RunningProcess {
  const child = spawn(process.execPath, [fileURLToPath(new URL(entry, import.meta.url))], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exit = once(child, 'close').then(([code, signal]) => ({
    code: code as number | null,
    signal: signal as NodeJS.Signals | null,
  }));
  const started = { child, output: () => output, exit };
  running.push(started);
  return started;
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function waitForHealth(port: number): Promise<unknown> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://localhost:${port.toString()}/health`);
      return await response.json();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw new Error('El proceso no respondió a tiempo');
}

describe('api and worker processes', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  afterEach(async () => {
    for (const { child, exit } of running.splice(0)) {
      child.kill('SIGKILL');
      await exit;
    }
  });

  it.each([
    ['api', API, 'SIGTERM'],
    ['worker', WORKER, 'SIGTERM'],
    ['api', API, 'SIGINT'],
  ] as const)('%s answers its health check and stops cleanly', async (name, entry, signal) => {
    const port = await freePort();
    const { child, exit } = start(entry, { NODE_ENV: 'development', PORT: port.toString() });

    expect(await waitForHealth(port)).toEqual({ status: 'ok', process: name });

    child.kill(signal);
    expect(await exit).toEqual({ code: 0, signal: null });
  });

  it.each([
    ['api', API],
    ['worker', WORKER],
  ])('%s does not start with an invalid configuration', async (_name, entry) => {
    const { exit, output } = start(entry, { NODE_ENV: 'production', PORT: 'secret-port' });

    expect((await exit).code).toBe(1);
    expect(output()).toContain('PORT: ');
    expect(output()).toContain('DATABASE_URL: ');
    expect(output()).not.toContain('secret-port');
  });

  it.each([
    ['api', API],
    ['worker', WORKER],
  ])('%s starts with the application role and closes its connections', async (name, entry) => {
    const port = await freePort();
    const { child, exit } = start(entry, {
      NODE_ENV: 'development',
      PORT: port.toString(),
      DATABASE_URL: db.appUrl,
    });

    expect(await waitForHealth(port)).toEqual({ status: 'ok', process: name });

    child.kill('SIGTERM');
    expect(await exit).toEqual({ code: 0, signal: null });
  });

  it.each([
    ['api', API],
    ['worker', WORKER],
  ])('%s does not start with a role that skips the row policies', async (_name, entry) => {
    const { exit, output } = start(entry, {
      NODE_ENV: 'development',
      PORT: (await freePort()).toString(),
      DATABASE_URL: db.ownerUrl,
    });

    expect((await exit).code).toBe(1);
    expect(output()).toContain('closy_app');
    expect(output()).not.toContain(db.ownerUrl);
  });

  it('T-30: api brings to the panel what the worker publishes, and an open panel does not hold it', async () => {
    const { restaurantId, username } = await createRestaurant(db.owner);
    await db.owner.query('UPDATE staff_users SET password_hash = $1 WHERE username = $2', [
      await hashPassword('una clave larga'),
      username,
    ]);
    const port = await freePort();
    const { child, exit } = start(API, {
      NODE_ENV: 'development',
      PORT: port.toString(),
      DATABASE_URL: db.appUrl,
    });
    await waitForHealth(port);
    const panel = `http://localhost:${port.toString()}/api/panel`;

    const signedIn = await fetch(`${panel}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'una clave larga' }),
    });
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? '';
    const live = await fetch(`${panel}/live`, { headers: { cookie } });
    let received = '';
    const ended = (async () => {
      for await (const chunk of live.body ?? []) {
        received += Buffer.from(chunk as Uint8Array).toString();
      }
    })();
    const arrives = async (text: string) => {
      const deadline = Date.now() + 5_000;
      while (!received.includes(text) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(received).toContain(text);
    };
    await arrives('resync');
    const orderId = randomUUID();
    await db.database.withRestaurant(restaurantId, (context) =>
      new PostgresPanelAlerts().publish(context, { kind: 'order_changed', orderId }),
    );
    await arrives(orderId);

    child.kill('SIGTERM');
    expect(await exit).toEqual({ code: 0, signal: null });
    await ended;
  });

  it('exits with an error when the port is taken', async () => {
    const server = createServer().listen(0);
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;

    try {
      const { exit, output } = start(API, { NODE_ENV: 'development', PORT: port.toString() });

      expect((await exit).code).toBe(1);
      expect(output()).toContain('EADDRINUSE');
    } finally {
      server.close();
    }
  });

  it('is ended by the time limit when the shutdown gets stuck', async () => {
    const port = await freePort();
    const { child, exit, output } = start(STUCK, {
      NODE_ENV: 'development',
      PORT: port.toString(),
    });
    await waitForHealth(port);

    child.kill('SIGTERM');

    expect((await exit).code).toBe(1);
    expect(output()).toContain('duration_ms=300');
  });

  it('T-32: a failure leaves no customer text, phones or secrets in the logs', async () => {
    const port = await freePort();
    const url = `http://localhost:${port.toString()}`;
    const { exit, output } = start(FAILING, {
      NODE_ENV: 'production',
      PORT: port.toString(),
      DATABASE_URL: db.appUrl,
      ...PRODUCTION_SERVICES,
      ...PRODUCTION_SECRETS,
      FAILURE_PHONE: '573001234567',
      FAILURE_TEXT: `quiero dos hamburguesas, soy 573001234567 ${Object.values(PRODUCTION_SECRETS).join(' ')}`,
    });
    await waitForHealth(port);

    await fetch(`${url}/handled`);
    expect((await fetch(`${url}/unhandled`)).status).toBe(500);
    await fetch(`${url}/lost`).catch(() => undefined);

    expect((await exit).code).toBe(1);
    const records = output()
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(records.filter(({ level }) => level === 'error')).toMatchObject([
      { context: 'FailingController', phone: '***4567', error: { name: 'Error' } },
      { context: 'ExceptionsHandler', error: { name: 'Error' } },
      { context: 'api', message: 'Error sin atender: el proceso se cierra' },
    ]);
    for (const hidden of ['hamburguesas', '573001234567', ...Object.values(PRODUCTION_SECRETS)]) {
      expect(output()).not.toContain(hidden);
    }
    expect(output()).toContain('failing-process.mjs');
  });
});
