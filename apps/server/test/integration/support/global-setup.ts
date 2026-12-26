import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import pg from 'pg';

const SERVER_DIR = fileURLToPath(new URL('../../../', import.meta.url));

// Node loads this file by itself, outside Jest: it cannot import other files of the project.

/** Owner connection of the test server. The role must be able to create databases and roles. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('Falta TEST_DATABASE_URL: las pruebas de integración usan un Postgres real');
  }
  return url;
}

export function databaseUrl(name: string): string {
  const url = new URL(testDatabaseUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

export function templateName(): string {
  return `${new URL(testDatabaseUrl()).pathname.slice(1)}_template`;
}

/**
 * Applies the migrations to an empty template database, once per run. Each test file then copies
 * it, so files never see each other's rows. The database of TEST_DATABASE_URL is never touched.
 */
export default async function globalSetup(): Promise<void> {
  const template = templateName();
  const client = new pg.Client({
    connectionString: testDatabaseUrl(),
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${template}"`);
  } finally {
    await client.end();
  }
  await promisify(execFile)(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    {
      cwd: SERVER_DIR,
      env: { ...process.env, DATABASE_MIGRATION_URL: databaseUrl(template) },
    },
  );
}
