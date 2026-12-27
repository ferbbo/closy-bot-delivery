import { Module } from '@nestjs/common';

import { AiModule } from '../../../platform/ai/ai.module.js';
import { notBuiltYet } from '../../../platform/not-built-yet.js';
import { WhatsAppModule } from '../../../platform/whatsapp/whatsapp.module.js';
import { InboundMedia } from './inbound-media.js';

/** Holds the place of the real one until M2.2 writes it: using it fails (D-45). */
class PendingInboundMedia extends InboundMedia {
  transcribe = notBuiltYet('Los archivos del cliente todavía no se atienden: lo implementa M2.2');
  keepImage = notBuiltYet('Los archivos del cliente todavía no se atienden: lo implementa M2.2');
}

/** Part of the orchestrator. The bucket comes from `StorageModule`, which is global. */
@Module({
  imports: [AiModule, WhatsAppModule],
  providers: [{ provide: InboundMedia, useClass: PendingInboundMedia }],
  exports: [InboundMedia],
})
export class MediaModule {}
