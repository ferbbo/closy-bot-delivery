import { Module } from '@nestjs/common';

import { KitchenModule } from '../../modules/kitchen/kitchen.module.js';
import { OrdersModule } from '../../modules/orders/orders.module.js';
import { OrderViewsModule } from '../order-views/order-views.module.js';

/** The orders and the tickets of the kitchen, at `/api/panel/orders`. M9.2 writes its routes. */
@Module({ imports: [OrdersModule, KitchenModule, OrderViewsModule] })
export class OrdersPanelModule {}
