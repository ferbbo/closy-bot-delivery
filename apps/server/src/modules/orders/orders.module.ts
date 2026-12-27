import { Module } from '@nestjs/common';

import { SafeError } from '../../platform/logging/safe-error.js';
import { KitchenModule } from '../kitchen/kitchen.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { Orders } from './orders.js';
import { Payments } from './payments.js';

/** They hold the place of the real ones until M6.1 and M6.2 write them: using them fails (D-45). */
class PendingOrders extends Orders {
  create = ordersNotBuiltYet;
  modify = ordersNotBuiltYet;
  transition = ordersNotBuiltYet;
  get = ordersNotBuiltYet;
  getByCart = ordersNotBuiltYet;
  listOfCustomer = ordersNotBuiltYet;
}

class PendingPayments extends Payments {
  registerReceipt = paymentsNotBuiltYet;
  assignReceipt = paymentsNotBuiltYet;
  markPaid = paymentsNotBuiltYet;
  listReceivables = paymentsNotBuiltYet;
  receiptUrl = paymentsNotBuiltYet;
}

function ordersNotBuiltYet(): Promise<never> {
  return Promise.reject(new SafeError('Los pedidos todavía no existen: los implementa M6.1'));
}

function paymentsNotBuiltYet(): Promise<never> {
  return Promise.reject(new SafeError('Los pagos todavía no existen: los implementa M6.2'));
}

@Module({
  imports: [KitchenModule, OutboxModule],
  providers: [
    { provide: Orders, useClass: PendingOrders },
    { provide: Payments, useClass: PendingPayments },
  ],
  exports: [Orders, Payments],
})
export class OrdersModule {}
