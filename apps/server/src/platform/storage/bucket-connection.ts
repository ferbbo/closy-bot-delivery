import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import { notBuiltYet } from '../not-built-yet.js';
import { Bucket } from './bucket.js';
import { FakeBucket } from './fake-bucket.js';

/** Holds the place of the real one until M2.2 writes it. */
class PendingBucket extends Bucket {
  protected override put = notBuiltYet('El bucket todavía no existe: lo implementa M2.2');
  protected override sign = notBuiltYet('El bucket todavía no existe: lo implementa M2.2');
}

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
    return new PendingBucket();
  }
  logger.warn('Falta configurar el bucket: los archivos se guardan en memoria y se pierden');
  return new FakeBucket();
}
