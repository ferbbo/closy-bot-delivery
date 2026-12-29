import { Module } from '@nestjs/common';

import { CartModule } from './modules/cart/cart.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { EscalationModule } from './modules/escalation/escalation.module.js';
import { KitchenModule } from './modules/kitchen/kitchen.module.js';
import { OrchestratorModule } from './modules/orchestrator/orchestrator.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { OutboxSenderModule } from './modules/outbox/outbox-sender.module.js';
import { HealthModule } from './platform/health/health.module.js';
import { SignalsModule } from './platform/signals/signals.module.js';
import { StorageModule } from './platform/storage/storage.module.js';

/** Turn runner, outbox sender, watchdog and signals. It serves HTTP only for its health check. */
@Module({
  imports: [
    HealthModule.forProcess('worker'),
    StorageModule,
    SignalsModule,
    OutboxSenderModule,
    CatalogModule,
    KitchenModule,
    OrdersModule,
    CartModule,
    EscalationModule,
    OrchestratorModule,
  ],
})
export class WorkerModule {}
