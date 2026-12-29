import { Module } from '@nestjs/common';

import { AiModule } from '../ai/ai.module.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { AppLogger } from '../logging/app-logger.js';
import { connectOpsChannel, OpsChannel } from './ops-channel.js';
import { SignalWatch } from './signal-watch.js';

/** Only the worker imports it, and it exports nothing. */
@Module({
  imports: [AiModule],
  providers: [
    SignalWatch,
    {
      provide: OpsChannel,
      inject: [APP_CONFIG, AppLogger],
      useFactory: (config: AppConfig, logger: AppLogger) =>
        connectOpsChannel(config, logger.for('OpsChannel')),
    },
  ],
})
export class SignalsModule {}
