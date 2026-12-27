import { Module } from '@nestjs/common';

import { AiModule } from '../../platform/ai/ai.module.js';
import { AgentModule } from '../agent/agent.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { EscalationModule } from '../escalation/escalation.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { MediaModule } from './media/media.module.js';

/**
 * Runs the turns. Only the worker imports it, and it exports nothing. M2.1 adds the runner and the
 * watchdog: until then, the messages wait in their conversation.
 */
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
})
export class OrchestratorModule {}
