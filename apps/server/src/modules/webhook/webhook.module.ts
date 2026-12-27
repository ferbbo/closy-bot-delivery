import { Module } from '@nestjs/common';

import { OutboxModule } from '../outbox/outbox.module.js';
import { MessageInbox } from './message-inbox.js';
import { WebhookController } from './webhook.controller.js';
import { WebhookReceiver } from './webhook-receiver.js';

/** Receives what Meta sends to `/webhooks/whatsapp`. It exports nothing. */
@Module({
  imports: [OutboxModule],
  controllers: [WebhookController],
  providers: [WebhookReceiver, MessageInbox],
})
export class WebhookModule {}
