import { Module } from '@nestjs/common';

import { WebhookModule } from './modules/webhook/webhook.module.js';
import { PanelModule } from './panel/panel.module.js';
import { HealthModule } from './platform/health/health.module.js';
import { StorageModule } from './platform/storage/storage.module.js';

/** Webhook, panel API and live alerts. */
@Module({
  imports: [HealthModule.forProcess('api'), StorageModule, WebhookModule, PanelModule],
})
export class ApiModule {}
