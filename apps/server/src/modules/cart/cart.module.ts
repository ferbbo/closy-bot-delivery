import { Module } from '@nestjs/common';

import { SafeError } from '../../platform/logging/safe-error.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { Carts } from './cart.js';

/** Holds the place of the real one until M5 writes it: using it fails (D-45). */
class PendingCarts extends Carts {
  load = notBuiltYet;
  view = notBuiltYet;
  change = notBuiltYet;
  setDelivery = notBuiltYet;
  setPaymentMethod = notBuiltYet;
  editOrder = notBuiltYet;
  summarize = notBuiltYet;
  review = notBuiltYet;
  save = notBuiltYet;
  place = notBuiltYet;
}

function notBuiltYet(): Promise<never> {
  return Promise.reject(new SafeError('El carrito todavía no existe: lo implementa M5'));
}

@Module({
  imports: [CatalogModule, OrdersModule],
  providers: [{ provide: Carts, useClass: PendingCarts }],
  exports: [Carts],
})
export class CartModule {}
