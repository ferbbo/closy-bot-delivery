import { Module } from '@nestjs/common';

import { CatalogModule } from '../../modules/catalog/catalog.module.js';
import { OrdersModule } from '../../modules/orders/orders.module.js';
import { OrderViewsModule } from '../order-views/order-views.module.js';
import { MenuController } from './menu.controller.js';
import { PaymentsController } from './payments.controller.js';

/** What is owed, at `/api/panel/payments`, and what is sold out, at `/api/panel/menu`. */
@Module({
  imports: [OrdersModule, CatalogModule, OrderViewsModule],
  controllers: [PaymentsController, MenuController],
})
export class PaymentsPanelModule {}
