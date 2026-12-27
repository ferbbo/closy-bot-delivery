import { Module } from '@nestjs/common';

import { SafeError } from '../../platform/logging/safe-error.js';
import { KitchenModule } from '../kitchen/kitchen.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { Orders } from './orders.js';
import { Payments } from './payments.js';
import { PostgresOrders } from './postgres-orders.js';

/** It holds the place of the real one until M6.2 writes it: using it fails (D-45). */
class PendingPayments extends Payments {
  registerReceipt = paymentsNotBuiltYet;
  assignReceipt = paymentsNotBuiltYet;
  markPaid = paymentsNotBuiltYet;
  listReceivables = paymentsNotBuiltYet;
  receiptUrl = paymentsNotBuiltYet;
}

function paymentsNotBuiltYet(): Promise<never> {
  return Promise.reject(new SafeError('Los pagos todavía no existen: los implementa M6.2'));
}

@Module({
  imports: [KitchenModule, OutboxModule],
  providers: [
    { provide: Orders, useClass: PostgresOrders },
    { provide: Payments, useClass: PendingPayments },
  ],
  exports: [Orders, Payments],
})
export class OrdersModule {}
