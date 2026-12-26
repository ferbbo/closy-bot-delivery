import { Module } from '@nestjs/common';

import { HealthModule } from './platform/health/health.module.js';

/** Webhook, panel API and live alerts. */
@Module({ imports: [HealthModule.forProcess('api')] })
export class ApiModule {}
