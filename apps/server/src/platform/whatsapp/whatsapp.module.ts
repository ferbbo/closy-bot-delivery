import { Module } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { AppLogger } from '../logging/app-logger.js';
import { AccessTokenVault } from './access-token-vault.js';
import { WhatsAppClient } from './whatsapp-client.js';
import { connectWhatsApp, type WhatsAppConnection } from './whatsapp-connection.js';

const CONNECTION = Symbol('WHATSAPP_CONNECTION');

/** One connection for the outbox, which sends, and for the turn, which downloads files. */
@Module({
  providers: [
    {
      provide: CONNECTION,
      inject: [APP_CONFIG, AppLogger],
      useFactory: (config: AppConfig, logger: AppLogger) =>
        connectWhatsApp(config, logger.for('WhatsApp')),
    },
    {
      provide: WhatsAppClient,
      inject: [CONNECTION],
      useFactory: ({ client }: WhatsAppConnection) => client,
    },
    {
      provide: AccessTokenVault,
      inject: [CONNECTION],
      useFactory: ({ vault }: WhatsAppConnection) => vault,
    },
  ],
  exports: [WhatsAppClient, AccessTokenVault],
})
export class WhatsAppModule {}
