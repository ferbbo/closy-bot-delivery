import { Module } from '@nestjs/common';

import { Outbox } from './outbox.js';
import { PostgresOutbox } from './postgres-outbox.js';

/** What other modules use, in both processes. Sending is in `OutboxSenderModule`. */
@Module({
  providers: [{ provide: Outbox, useClass: PostgresOutbox }],
  exports: [Outbox],
})
export class OutboxModule {}
