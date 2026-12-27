import { Global, Module } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { AppLogger } from '../logging/app-logger.js';
import { connectBucket } from './bucket-connection.js';
import { Bucket } from './bucket.js';

/** For both processes: the worker saves the files and the panel links to them. */
@Global()
@Module({
  providers: [
    {
      provide: Bucket,
      inject: [APP_CONFIG, AppLogger],
      useFactory: (config: AppConfig, logger: AppLogger) =>
        connectBucket(config, logger.for('Bucket')),
    },
  ],
  exports: [Bucket],
})
export class StorageModule {}
