import { Module } from '@nestjs/common';

import { AiModule } from '../../../platform/ai/ai.module.js';
import { WhatsAppModule } from '../../../platform/whatsapp/whatsapp.module.js';
import { InboundMedia } from './inbound-media.js';
import { PostgresInboundMedia } from './postgres-inbound-media.js';

/** Part of the orchestrator. The bucket comes from `StorageModule`, which is global. */
@Module({
  imports: [AiModule, WhatsAppModule],
  providers: [{ provide: InboundMedia, useClass: PostgresInboundMedia }],
  exports: [InboundMedia],
})
export class MediaModule {}
