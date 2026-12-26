import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import pg from 'pg';

describe('Postgres', () => {
  let client: pg.Client | undefined;

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) {
      throw new Error('Falta TEST_DATABASE_URL: las pruebas de integración usan un Postgres real');
    }
    client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
    await client.connect();
  });

  afterAll(async () => {
    await client?.end();
  });

  it('is a real server, version 16 or later', async () => {
    const result = await client?.query<{ version: number }>(
      "SELECT current_setting('server_version_num')::int AS version",
    );

    expect(result?.rows[0]?.version).toBeGreaterThanOrEqual(160_000);
  });
});
