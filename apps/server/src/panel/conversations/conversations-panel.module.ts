import { Module } from '@nestjs/common';

import { EscalationModule } from '../../modules/escalation/escalation.module.js';
import { OutboxModule } from '../../modules/outbox/outbox.module.js';

/** The threads, at `/api/panel/conversations`. M9.3 writes its routes. */
@Module({ imports: [EscalationModule, OutboxModule] })
export class ConversationsPanelModule {}
