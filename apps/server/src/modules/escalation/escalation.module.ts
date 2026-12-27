import { Module } from '@nestjs/common';

import { SafeError } from '../../platform/logging/safe-error.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { Escalation } from './escalation.js';

/** Holds the place of the real one until M4.1 writes it: using it fails (D-45). */
class PendingEscalation extends Escalation {
  attentionOf = notBuiltYet;
  escalate = notBuiltYet;
  take = notBuiltYet;
  release = notBuiltYet;
}

function notBuiltYet(): Promise<never> {
  return Promise.reject(new SafeError('El escalamiento todavía no existe: lo implementa M4.1'));
}

@Module({
  imports: [OutboxModule],
  providers: [{ provide: Escalation, useClass: PendingEscalation }],
  exports: [Escalation],
})
export class EscalationModule {}
