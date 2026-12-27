import { Module } from '@nestjs/common';

import { OutboxModule } from '../outbox/outbox.module.js';
import { Escalation } from './escalation.js';
import { PostgresEscalation } from './postgres-escalation.js';

@Module({
  imports: [OutboxModule],
  providers: [{ provide: Escalation, useClass: PostgresEscalation }],
  exports: [Escalation],
})
export class EscalationModule {}
