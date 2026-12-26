import { type DynamicModule, Module } from '@nestjs/common';

import { Clock } from './clock/clock.js';
import { AppLogger } from './logging/app-logger.js';

/** What every module may ask for without importing anything: the time and the logs. */
@Module({})
export class PlatformModule {
  static with({ clock, logger }: { clock: Clock; logger: AppLogger }): DynamicModule {
    return {
      module: PlatformModule,
      global: true,
      providers: [
        { provide: Clock, useValue: clock },
        { provide: AppLogger, useValue: logger },
      ],
      exports: [Clock, AppLogger],
    };
  }
}
