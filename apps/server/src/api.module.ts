import { Module } from '@nestjs/common';

import { AdminModule } from './admin/admin.module.js';
import { WebhookModule } from './modules/webhook/webhook.module.js';
import { PanelModule } from './panel/panel.module.js';
import { HealthModule } from './platform/health/health.module.js';
import { StorageModule } from './platform/storage/storage.module.js';

/** Webhook, panel API, live alerts and the administration of the service. */
@Module({
  imports: [HealthModule.forProcess('api'), StorageModule, WebhookModule, PanelModule, AdminModule],
})
export class ApiModule {}
