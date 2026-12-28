import { Module } from '@nestjs/common';

import { EscalationModule } from '../../modules/escalation/escalation.module.js';
import { OutboxModule } from '../../modules/outbox/outbox.module.js';
import { StaffNamesModule } from '../staff-names/staff-names.module.js';

/** The threads, at `/api/panel/conversations`. M9.3 writes its routes. */
@Module({ imports: [EscalationModule, OutboxModule, StaffNamesModule] })
export class ConversationsPanelModule {}
