import { Module } from '@nestjs/common';

import { OutboxModule } from './outbox.module.js';

/** Sends what is waiting. Only the worker imports it. Its providers arrive with M8. */
@Module({ imports: [OutboxModule] })
export class OutboxSenderModule {}
