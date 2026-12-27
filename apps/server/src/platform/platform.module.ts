import { type DynamicModule, Module } from '@nestjs/common';

import { PanelAlerts } from './alerts/panel-alerts.js';
import { PostgresPanelAlerts } from './alerts/postgres-panel-alerts.js';
import { Clock } from './clock/clock.js';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { AppLogger } from './logging/app-logger.js';

/** What every module may ask for without importing anything. */
@Module({})
export class PlatformModule {
  static with({
    config,
    clock,
    logger,
  }: {
    config: AppConfig;
    clock: Clock;
    logger: AppLogger;
  }): DynamicModule {
    return {
      module: PlatformModule,
      global: true,
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: Clock, useValue: clock },
        { provide: AppLogger, useValue: logger },
        { provide: PanelAlerts, useClass: PostgresPanelAlerts },
      ],
      exports: [APP_CONFIG, Clock, AppLogger, PanelAlerts],
    };
  }
}
