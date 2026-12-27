import type { RestaurantContext } from '../../platform/database/database.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import type { FakeOrders } from './fake-orders.js';
import type { Order, OrderActor } from './orders.js';
import {
  type AssignReceiptOutcome,
  type PaidOutcome,
  Payments,
  type ReceiptOutcome,
} from './payments.js';

interface FakeImage {
  restaurantId: string;
  conversationId: string;
  messageId: string;
}

/** Pays the orders of a `FakeOrders`, with its clock, its kitchen and its alerts. */
export class FakePayments extends Payments {
  private readonly images: FakeImage[] = [];

  constructor(private readonly orders: FakeOrders) {
    super();
  }

  /** An image that the customer sent, with its file already stored. */
  addImage(image: FakeImage): void {
    this.images.push({ ...image });
  }

  async registerReceipt(
    context: RestaurantContext,
    { customerId, messageId }: { customerId: string; messageId: string },
  ): Promise<ReceiptOutcome> {
    const order = this.orders
      .listAll(context)
      .findLast(
        ({ customerId: owner, status, payment }) =>
          owner === customerId &&
          payment.status !== 'paid' &&
          status !== 'cancelled' &&
          status !== 'rejected',
      );
    if (!order) {
      return { outcome: 'no_unpaid_order' };
    }
    return {
      outcome: 'attached',
      order: await this.attach(context, order.id, messageId, { kind: 'customer' }),
    };
  }

  async assignReceipt(
    context: RestaurantContext,
    {
      orderId,
      messageId,
      staffUserId,
    }: { orderId: string; messageId: string; staffUserId: string },
  ): Promise<AssignReceiptOutcome> {
    const order = this.find(context, orderId);
    const isTheirs = this.images.some(
      (image) =>
        image.restaurantId === context.restaurantId &&
        image.conversationId === order?.conversationId &&
        image.messageId === messageId,
    );
    if (!order || !isTheirs) {
      return { outcome: 'not_found' };
    }
    if (order.payment.status === 'paid') {
      return { outcome: 'already_paid', order };
    }
    const by = { kind: 'staff', staffUserId } as const;
    for (const { id, payment } of this.orders.listAll(context)) {
      const hadIt = payment.status === 'receipt_received' && payment.receiptMessageId === messageId;
      if (hadIt && id !== orderId) {
        await this.orders.setPayment(context, id, { status: 'pending' }, by);
      }
    }
    return { outcome: 'attached', order: await this.attach(context, orderId, messageId, by) };
  }

  async markPaid(
    context: RestaurantContext,
    {
      orderId,
      paidWith,
      staffUserId,
    }: { orderId: string; paidWith: PaymentMethod; staffUserId: string },
  ): Promise<PaidOutcome> {
    const order = this.find(context, orderId);
    if (!order) {
      return { outcome: 'not_found' };
    }
    if (order.payment.status === 'paid') {
      return { outcome: 'already_paid', order };
    }
    const { payment } = order;
    const paid = await this.orders.markPaid(context, orderId, {
      paidWith,
      staffUserId,
      receiptMessageId: payment.status === 'receipt_received' ? payment.receiptMessageId : null,
    });
    return { outcome: 'paid', order: paid };
  }

  listReceivables(context: RestaurantContext): Promise<Order[]> {
    return Promise.resolve(
      this.orders
        .listAll(context)
        .filter(({ status, payment }) => status === 'delivered' && payment.status !== 'paid'),
    );
  }

  receiptUrl(context: RestaurantContext, orderId: string): Promise<string | null> {
    const payment = this.find(context, orderId)?.payment;
    const messageId = payment && 'receiptMessageId' in payment ? payment.receiptMessageId : null;
    return Promise.resolve(messageId === null ? null : `https://bucket.test/${messageId}`);
  }

  /** Without waiting: between reading an order and changing it nothing else may run. */
  private find(context: RestaurantContext, orderId: string): Order | undefined {
    return this.orders.listAll(context).find(({ id }) => id === orderId);
  }

  private attach(
    context: RestaurantContext,
    orderId: string,
    receiptMessageId: string,
    by: OrderActor,
  ): Promise<Order> {
    return this.orders.setPayment(
      context,
      orderId,
      { status: 'receipt_received', receiptMessageId },
      by,
    );
  }
}
