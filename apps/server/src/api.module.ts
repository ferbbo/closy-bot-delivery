import { Module } from '@nestjs/common';

import { CatalogModule } from './modules/catalog/catalog.module.js';
import { EscalationModule } from './modules/escalation/escalation.module.js';
import { KitchenModule } from './modules/kitchen/kitchen.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { WebhookModule } from './modules/webhook/webhook.module.js';
import { HealthModule } from './platform/health/health.module.js';
import { StorageModule } from './platform/storage/storage.module.js';

/** Webhook, panel API and live alerts. */
@Module({
  imports: [
    HealthModule.forProcess('api'),
    StorageModule,
    WebhookModule,
    CatalogModule,
    KitchenModule,
    OrdersModule,
    EscalationModule,
  ],
})
export class ApiModule {}
