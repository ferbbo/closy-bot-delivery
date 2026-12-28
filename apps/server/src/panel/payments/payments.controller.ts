import { Body, ConflictException, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { z } from 'zod';

import { Payments } from '../../modules/orders/payments.js';
import { Database } from '../../platform/database/database.js';
import { PaymentMethod } from '../../platform/database/generated/enums.js';
import type { StaffSession } from '../access/panel-access.js';
import { CurrentStaff } from '../access/staff-guard.js';
import type { OrderConflict, OrderView } from '../api/orders.js';
import { PanelController } from '../http/panel-controller.js';
import { ValidPipe } from '../http/valid-pipe.js';
import { OrderViews } from '../order-views/order-views.js';

const paymentSchema = z.object({ paidWith: z.enum(PaymentMethod) });

@PanelController('payments')
export class PaymentsController {
  constructor(
    private readonly database: Database,
    private readonly payments: Payments,
    private readonly views: OrderViews,
  ) {}

  /** What was delivered and nobody has paid, from the oldest (F-28). */
  @Get()
  receivables(@CurrentStaff() { restaurantId }: StaffSession): Promise<OrderView[]> {
    return this.database.withRestaurant(restaurantId, async (context) =>
      this.views.of(context, await this.payments.listReceivables(context)),
    );
  }

  /** In any status of the order, which only moves if it was waiting for this (D-22). */
  @Put(':orderId')
  markPaid(
    @CurrentStaff() { restaurantId, staffUserId }: StaffSession,
    @Param('orderId', new ValidPipe(z.guid())) orderId: string,
    @Body(new ValidPipe(paymentSchema)) { paidWith }: z.infer<typeof paymentSchema>,
  ): Promise<OrderView> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const result = await this.payments.markPaid(context, { orderId, paidWith, staffUserId });
      if (result.outcome === 'not_found') {
        throw new NotFoundException();
      }
      const order = await this.views.ofOne(context, result.order);
      if (result.outcome === 'already_paid') {
        throw new ConflictException({ code: 'already_paid', order } satisfies OrderConflict);
      }
      return order;
    });
  }
}
