import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { AppConfig } from '../config/app-config.js';
import { connectBucket } from './bucket-connection.js';
import { FakeBucket } from './fake-bucket.js';
import { S3Bucket } from './s3-bucket.js';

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

  it('is the configured one when nothing is missing', async () => {
    const { logger, records } = recordingLogger();
    const bucket = connectBucket(CONFIGURED, logger);
    const restaurantId = randomUUID();

    expect(bucket).toBeInstanceOf(S3Bucket);
    expect(records).toEqual([]);
    const url = await bucket.signedUrl({
      restaurantId,
      key: `restaurantes/${restaurantId}/foto.jpg`,
      expiresInSeconds: 60,
    });
    expect(url).toMatch(/^https:\/\/closy\.bucket\.example\.com\/restaurantes\//);
    expect(url).toMatch(/X-Amz-Credential=bucket-id-value%2F\d{8}%2Fauto%2Fs3%2Faws4_request/);
  });
});
