import { Module } from '@nestjs/common';

import { AccessModule } from './access/access.module.js';
import { ConversationsPanelModule } from './conversations/conversations-panel.module.js';
import { LiveModule } from './live/live.module.js';
import { OrdersPanelModule } from './orders/orders-panel.module.js';
import { PaymentsPanelModule } from './payments/payments-panel.module.js';

/** The HTTP of the panel, over the modules of the domain. It has no rules of its own. */
@Module({
  imports: [
    AccessModule,
    LiveModule,
    OrdersPanelModule,
    ConversationsPanelModule,
    PaymentsPanelModule,
  ],
})
export class PanelModule {}
