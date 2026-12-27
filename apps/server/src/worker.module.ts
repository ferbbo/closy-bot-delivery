import { Module } from '@nestjs/common';

import { CatalogModule } from './modules/catalog/catalog.module.js';
import { KitchenModule } from './modules/kitchen/kitchen.module.js';
import { OutboxSenderModule } from './modules/outbox/outbox-sender.module.js';
import { HealthModule } from './platform/health/health.module.js';

/** Turn runner, outbox sender and watchdog. It serves HTTP only for its health check. */
@Module({
  imports: [HealthModule.forProcess('worker'), OutboxSenderModule, CatalogModule, KitchenModule],
})
export class WorkerModule {}
