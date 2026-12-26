import { Module } from '@nestjs/common';

import { HealthModule } from './platform/health/health.module.js';

/** Turn runner, outbox sender and watchdog. It serves HTTP only for its health check. */
@Module({ imports: [HealthModule.forProcess('worker')] })
export class WorkerModule {}
