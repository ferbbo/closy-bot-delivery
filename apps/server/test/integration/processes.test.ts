import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';

import { createTestDatabase, type TestDatabase } from './support/test-database.js';

const API = '../../dist/main.api.js';
const WORKER = '../../dist/main.worker.js';
const STUCK = './fixtures/stuck-process.mjs';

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
    expect(output()).toContain('300 ms');
  });
});
