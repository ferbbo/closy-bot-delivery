import { Module } from '@nestjs/common';

import { CatalogModule } from '../../modules/catalog/catalog.module.js';
import { OrdersModule } from '../../modules/orders/orders.module.js';
import { OrderViewsModule } from '../order-views/order-views.module.js';

/**
 * What is owed, at `/api/panel/payments`, and what is sold out, at `/api/panel/menu`. M9.4 writes
 * its routes.
 */
@Module({ imports: [OrdersModule, CatalogModule, OrderViewsModule] })
export class PaymentsPanelModule {}
