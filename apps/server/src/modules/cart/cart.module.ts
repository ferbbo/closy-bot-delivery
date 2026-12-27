import { Module } from '@nestjs/common';

import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { Carts } from './cart.js';
import { PostgresCarts } from './postgres-carts.js';

@Module({
  imports: [CatalogModule, OrdersModule],
  providers: [{ provide: Carts, useClass: PostgresCarts }],
  exports: [Carts],
})
export class CartModule {}
