import { randomUUID } from 'node:crypto';

import { Global, Module } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { Database } from '../../platform/database/database.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { PanelAccess } from './panel-access.js';
import { PostgresPanelAccess } from './postgres-panel-access.js';
import { SessionController, SignInController } from './session.controller.js';

/** Global, because `StaffGuard` asks for `PanelAccess` from the module of each screen. */
@Global()
@Module({
  controllers: [SignInController, SessionController],
  providers: [
    {
      provide: PanelAccess,
      useFactory: (database: Database, clock: Clock, config: AppConfig, logger: AppLogger) =>
        new PostgresPanelAccess(
          database,
          clock,
          sessionSecret(config, logger.for(AccessModule.name)),
          logger,
        ),
      inject: [Database, Clock, APP_CONFIG, AppLogger],
    },
  ],
  exports: [PanelAccess],
})
export class AccessModule {}

/** Production does not start without it. Elsewhere, one that nobody knows is enough. */
export function sessionSecret({ SESSION_SECRET }: AppConfig, logger: AppLogger): string {
  if (SESSION_SECRET !== undefined) {
    return SESSION_SECRET;
  }
  logger.warn('Falta SESSION_SECRET: las sesiones terminan cuando el proceso se reinicia');
  return randomUUID();
}
