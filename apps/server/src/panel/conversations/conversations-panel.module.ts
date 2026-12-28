import { Module } from '@nestjs/common';

import { EscalationModule } from '../../modules/escalation/escalation.module.js';
import { OrdersModule } from '../../modules/orders/orders.module.js';
import { OutboxModule } from '../../modules/outbox/outbox.module.js';
import { StaffNamesModule } from '../staff-names/staff-names.module.js';
import { ConversationsController } from './conversations.controller.js';

/** The threads, at `/api/panel/conversations`. */
@Module({
  imports: [EscalationModule, OutboxModule, OrdersModule, StaffNamesModule],
  controllers: [ConversationsController],
})
export class ConversationsPanelModule {}
