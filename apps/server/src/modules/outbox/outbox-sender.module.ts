import { Module } from '@nestjs/common';

import { WhatsAppModule } from '../../platform/whatsapp/whatsapp.module.js';
import { OutboxDispatcher } from './outbox-dispatcher.js';
import { OutboxQueue } from './outbox-queue.js';
import { OutboxSender } from './outbox-sender.js';

/** Sends what is waiting. Only the worker imports it. */
@Module({
  imports: [WhatsAppModule],
  providers: [OutboxQueue, OutboxDispatcher, OutboxSender],
})
export class OutboxSenderModule {}
