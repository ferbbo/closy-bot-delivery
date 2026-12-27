import { Module } from '@nestjs/common';

import { CatalogModule } from './modules/catalog/catalog.module.js';
import { KitchenModule } from './modules/kitchen/kitchen.module.js';
import { WebhookModule } from './modules/webhook/webhook.module.js';
import { HealthModule } from './platform/health/health.module.js';

/** Webhook, panel API and live alerts. */
@Module({
  imports: [HealthModule.forProcess('api'), WebhookModule, CatalogModule, KitchenModule],
})
export class ApiModule {}
