import { Module } from '@nestjs/common';

import { OutboxModule } from '../outbox/outbox.module.js';

/** Receives what Meta sends to `/webhooks/whatsapp`. Its controller arrives with M1. */
@Module({ imports: [OutboxModule] })
export class WebhookModule {}
