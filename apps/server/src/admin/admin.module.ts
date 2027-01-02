import { Module } from '@nestjs/common';

import { sessionSecret } from '../panel/access/access.module.js';
import { Clock } from '../platform/clock/clock.js';
import { APP_CONFIG, type AppConfig } from '../platform/config/app-config.js';
import { Database } from '../platform/database/database.js';
import { AppLogger } from '../platform/logging/app-logger.js';
import { AdminAccess } from './access/admin-access.js';
import {
  AdminSessionController,
  AdminSignInController,
} from './access/admin-session.controller.js';
import { BusinessesController } from './businesses/businesses.controller.js';

/** What whoever operates the service sees of all the restaurants (F-29). It only reads. */
@Module({
  controllers: [AdminSignInController, AdminSessionController, BusinessesController],
  providers: [
    {
      provide: AdminAccess,
      useFactory: (database: Database, clock: Clock, config: AppConfig, logger: AppLogger) =>
        new AdminAccess(
          database,
          clock,
          sessionSecret(config, logger.for(AdminModule.name)),
          logger,
        ),
      inject: [Database, Clock, APP_CONFIG, AppLogger],
    },
  ],
})
export class AdminModule {}
