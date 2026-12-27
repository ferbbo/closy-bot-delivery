import { Module } from '@nestjs/common';

import { SafeError } from '../../platform/logging/safe-error.js';
import { type DeliveryStatusOutcome, type EnqueuedMessage, Outbox } from './outbox.js';

/**
 * Holds the place of the real one until M8 writes it. It fails instead of using the fake: a message
 * kept in memory would be lost without anyone knowing.
 */
class PendingOutbox extends Outbox {
  enqueue(): Promise<EnqueuedMessage> {
    return notBuiltYet();
  }

  recordDeliveryStatus(): Promise<DeliveryStatusOutcome> {
    return notBuiltYet();
  }
}

function notBuiltYet(): Promise<never> {
  return Promise.reject(new SafeError('El outbox todavía no existe: lo implementa M8'));
}

/** What other modules use, in both processes. Sending is in `OutboxSenderModule`. */
@Module({
  providers: [{ provide: Outbox, useClass: PendingOutbox }],
  exports: [Outbox],
})
export class OutboxModule {}
