import { Module } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { connectWhatsApp } from '../../platform/whatsapp/whatsapp-connection.js';
import { OutboxDispatcher } from './outbox-dispatcher.js';
import { OutboxQueue } from './outbox-queue.js';
import { OutboxSender } from './outbox-sender.js';

/** Sends what is waiting. Only the worker imports it. */
@Module({
  providers: [
    OutboxQueue,
    OutboxDispatcher,
    {
      provide: OutboxSender,
      inject: [OutboxQueue, APP_CONFIG, AppLogger],
      useFactory: (queue: OutboxQueue, config: AppConfig, logger: AppLogger) => {
        const { client, vault } = connectWhatsApp(config, logger.for('WhatsApp'));
        return new OutboxSender(queue, client, vault, logger);
      },
    },
  ],
})
export class OutboxSenderModule {}
