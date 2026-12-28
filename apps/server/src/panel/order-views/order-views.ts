import { Injectable } from '@nestjs/common';

import { type Order, itemTotalOf, type OrderPayment } from '../../modules/orders/orders.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import type { OrderView, PaymentView } from '../api/orders.js';
import { StaffNames } from '../staff-names/staff-names.js';

/**
 * Turns the orders of the modules into what the screens show: it adds the names of the customer
 * and of the staff. It is the only place of the panel that reads `customers`.
 */
@Injectable()
export class OrderViews {
  constructor(private readonly staffNames: StaffNames) {}

  /** In the same order. All of them must be of the restaurant of the context. */
  async of(context: RestaurantContext, orders: Order[]): Promise<OrderView[]> {
    const { tx, restaurantId } = context;
    const customers = await tx.customer.findMany({
      where: { restaurantId, id: { in: orders.map(({ customerId }) => customerId) } },
      select: { id: true, name: true, phone: true },
    });
    const customerOf = new Map(customers.map((customer) => [customer.id, customer]));
    const staffName = await this.staffNames.of(context, orders.flatMap(staffIdsOf));
    return orders.map((order) => {
      const customer = customerOf.get(order.customerId);
      if (!customer) {
        throw new SafeError('Un pedido nombra a un cliente que no es de su restaurante');
      }
      const { name, phone } = customer;
      return viewOf(order, { name, phone }, staffName);
    });
  }

  async ofOne(context: RestaurantContext, order: Order): Promise<OrderView> {
    const [view] = await this.of(context, [order]);
    if (!view) {
      throw new SafeError('Falta la vista de un pedido');
    }
    return view;
  }
}

function viewOf(
  order: Order,
  customer: OrderView['customer'],
  staffName: (staffUserId: string) => string,
): OrderView {
  const { by, at } = order.lastTransition;
  return {
    id: order.id,
    code: order.code,
    conversationId: order.conversationId,
    createdAt: order.createdAt.toISOString(),
    takenBy: order.takenBy,
    customer,
    items: order.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      modifiers: item.modifiers.map(({ name }) => name),
      notes: item.notes,
      total: itemTotalOf(item),
    })),
    address: order.address,
    paymentMethod: order.paymentMethod,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    status: order.status,
    hold: order.hold,
    lastChange: {
      by: by.kind,
      staffName: by.kind === 'staff' ? staffName(by.staffUserId) : null,
      at: at.toISOString(),
    },
    staffMoves: order.staffMoves,
    payment: paymentViewOf(order.payment, staffName),
  };
}

function paymentViewOf(
  payment: OrderPayment,
  staffName: (staffUserId: string) => string,
): PaymentView {
  switch (payment.status) {
    case 'pending':
      return { status: 'pending', receiptMessageId: null };
    case 'receipt_received':
      return { status: 'receipt_received', receiptMessageId: payment.receiptMessageId };
    case 'paid':
      return {
        status: 'paid',
        receiptMessageId: payment.receiptMessageId,
        paidWith: payment.paidWith,
        paidAt: payment.paidAt.toISOString(),
        paidByName: staffName(payment.paidByStaffUserId),
      };
  }
}

function staffIdsOf({ lastTransition: { by }, payment }: Order): string[] {
  return [
    ...(by.kind === 'staff' ? [by.staffUserId] : []),
    ...(payment.status === 'paid' ? [payment.paidByStaffUserId] : []),
  ];
}
