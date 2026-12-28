import { Module } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { LiveAlerts } from './live-alerts.js';
import { LiveController } from './live.controller.js';
import { DEFAULT_LIVE_TIMES, LIVE_TIMES, type LiveTimes } from './live-times.js';
import { PostgresLiveAlerts } from './postgres-live-alerts.js';

/** The route that brings the alerts to the web, over `LiveAlerts`. */
@Module({
  controllers: [LiveController],
  providers: [
    { provide: LIVE_TIMES, useValue: DEFAULT_LIVE_TIMES },
    {
      provide: LiveAlerts,
      useFactory: ({ DATABASE_URL }: AppConfig, logger: AppLogger, times: LiveTimes) =>
        new PostgresLiveAlerts(DATABASE_URL, logger, times),
      inject: [APP_CONFIG, AppLogger, LIVE_TIMES],
    },
  ],
})
export class LiveModule {}
