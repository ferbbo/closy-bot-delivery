import { SystemClock } from '../clock/clock.js';
import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import type { Bucket } from './bucket.js';
import { FakeBucket } from './fake-bucket.js';
import { S3Bucket } from './s3-bucket.js';

/** The bucket, or its fake version if a setting is missing. Not in production (D-30). */
export function connectBucket(config: AppConfig, logger: AppLogger): Bucket {
  const {
    BUCKET_ENDPOINT,
    BUCKET_REGION,
    BUCKET_NAME,
    BUCKET_ACCESS_KEY_ID,
    BUCKET_SECRET_ACCESS_KEY,
  } = config;
  if (
    BUCKET_ENDPOINT &&
    BUCKET_REGION &&
    BUCKET_NAME &&
    BUCKET_ACCESS_KEY_ID &&
    BUCKET_SECRET_ACCESS_KEY
  ) {
    return new S3Bucket(
      {
        endpoint: BUCKET_ENDPOINT,
        name: BUCKET_NAME,
        region: BUCKET_REGION,
        accessKeyId: BUCKET_ACCESS_KEY_ID,
        secretAccessKey: BUCKET_SECRET_ACCESS_KEY,
      },
      // The provider compares the signature with the real time, never with the one of a test.
      new SystemClock(),
    );
  }
  logger.warn('Falta configurar el bucket: los archivos se guardan en memoria y se pierden');
  return new FakeBucket();
}
