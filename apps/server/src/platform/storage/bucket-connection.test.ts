import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { AppConfig } from '../config/app-config.js';
import { connectBucket } from './bucket-connection.js';
import { FakeBucket } from './fake-bucket.js';

const CONFIGURED: AppConfig = {
  NODE_ENV: 'development',
  PORT: 3000,
  LOG_LEVEL: 'info',
  BUCKET_ENDPOINT: 'https://bucket.example.com',
  BUCKET_REGION: 'auto',
  BUCKET_NAME: 'closy',
  BUCKET_ACCESS_KEY_ID: 'bucket-id-value',
  BUCKET_SECRET_ACCESS_KEY: 'bucket-key-value',
};

describe('connectBucket', () => {
  it.each([
    'BUCKET_ENDPOINT',
    'BUCKET_REGION',
    'BUCKET_NAME',
    'BUCKET_ACCESS_KEY_ID',
    'BUCKET_SECRET_ACCESS_KEY',
  ] as const)('keeps the files in memory without %s, and says so', (missing) => {
    const { logger, records } = recordingLogger();

    expect(connectBucket({ ...CONFIGURED, [missing]: undefined }, logger)).toBeInstanceOf(
      FakeBucket,
    );
    expect(records).toMatchObject([{ level: 'warn' }]);
  });

  it('does not use the fake one when everything is configured', async () => {
    const { logger, records } = recordingLogger();
    const bucket = connectBucket(CONFIGURED, logger);

    expect(bucket).not.toBeInstanceOf(FakeBucket);
    expect(records).toEqual([]);
    // Until M2.2.
    await expect(
      bucket.save({
        restaurantId: randomUUID(),
        name: 'nota.ogg',
        content: new Uint8Array(),
        contentType: 'audio/ogg',
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow('El bucket todavía no existe: lo implementa M2.2');
  });
});
