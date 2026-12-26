import { randomUUID } from 'node:crypto';

import pg from 'pg';

import { Database } from '../../../src/platform/database/database.js';
import { databaseUrl, templateName, testDatabaseUrl } from './global-setup.js';

export interface TestDatabase {
  /** What the application uses, connected as `closy_app`. */
  database: Database;
  /** The same connection, for a process under test. */
  appUrl: string;
  ownerUrl: string;
  /** Skips the row policies: only to prepare data and to check what is really stored. */
  owner: pg.Client;
  /** `closy_app` without the application code in between: what Postgres alone guarantees. */
  app: pg.Client;
  drop: () => Promise<void>;
}

/** A migrated and empty database, only for the calling test file. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `${templateName()}_${randomUUID().slice(0, 8)}`;
  await onServer(`CREATE DATABASE "${name}" TEMPLATE "${templateName()}"`);

  const ownerUrl = databaseUrl(name);
  const asApp = new URL(ownerUrl);
  // The server applies the role when the session starts, so no password has to be set for it.
  asApp.searchParams.set('options', '-c role=closy_app');
  const appUrl = asApp.toString();

  const owner = new pg.Client({ connectionString: ownerUrl });
  const app = new pg.Client({ connectionString: appUrl });
  const database = new Database(appUrl);
  await Promise.all([owner.connect(), app.connect()]);

  return {
    database,
    appUrl,
    ownerUrl,
    owner,
    app,
    drop: async () => {
      await Promise.all([owner.end(), app.end(), database.onApplicationShutdown()]);
      await onServer(`DROP DATABASE "${name}" WITH (FORCE)`);
    },
  };
}

async function onServer(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
