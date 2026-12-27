import { Module } from '@nestjs/common';

import { AiModule } from '../../platform/ai/ai.module.js';
import { AgentModule } from '../agent/agent.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { EscalationModule } from '../escalation/escalation.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { MediaModule } from './media/media.module.js';
import { TurnCloser } from './turn-closer.js';
import { TurnDispatcher } from './turn-dispatcher.js';
import { TurnQueue } from './turn-queue.js';
import { TurnReader } from './turn-reader.js';
import { TurnRunner } from './turn-runner.js';
import { Watchdog } from './watchdog.js';

/** Runs the turns. Only the worker imports it, and it exports nothing. */
@Module({
  imports: [
    AgentModule,
    AiModule,
    CatalogModule,
    EscalationModule,
    MediaModule,
    OrdersModule,
    OutboxModule,
  ],
  providers: [TurnQueue, TurnReader, TurnRunner, TurnCloser, TurnDispatcher, Watchdog],
})
export class OrchestratorModule {}
