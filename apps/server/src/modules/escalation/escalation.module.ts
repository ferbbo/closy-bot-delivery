import { Module } from '@nestjs/common';

import { OutboxModule } from '../outbox/outbox.module.js';
import { Conversations } from './conversations.js';
import { Escalation } from './escalation.js';
import { PostgresConversations } from './postgres-conversations.js';
import { PostgresEscalation } from './postgres-escalation.js';

@Module({
  imports: [OutboxModule],
  providers: [
    { provide: Escalation, useClass: PostgresEscalation },
    { provide: Conversations, useClass: PostgresConversations },
  ],
  exports: [Escalation, Conversations],
})
export class EscalationModule {}
