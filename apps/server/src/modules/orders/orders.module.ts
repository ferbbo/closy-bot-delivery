import { Module } from '@nestjs/common';

import { KitchenModule } from '../kitchen/kitchen.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { Orders } from './orders.js';
import { Payments } from './payments.js';
import { PostgresOrders } from './postgres-orders.js';
import { PostgresPayments } from './postgres-payments.js';

@Module({
  imports: [KitchenModule, OutboxModule],
  providers: [
    { provide: Orders, useClass: PostgresOrders },
    { provide: Payments, useClass: PostgresPayments },
  ],
  exports: [Orders, Payments],
})
export class OrdersModule {}
