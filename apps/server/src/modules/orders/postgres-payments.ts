import { Inject, Injectable, Optional } from '@nestjs/common';

import { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { Prisma } from '../../platform/database/generated/client.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { Bucket } from '../../platform/storage/bucket.js';
import { Outbox } from '../outbox/outbox.js';
import { fieldsOf, lockOrder, readChanged, recordEvent, whereUnchanged } from './order-changes.js';
import { isStopped } from './order-lifecycle.js';
import { readOrders } from './order-rows.js';
import { type Order, type OrderActor, Orders } from './orders.js';
import {
  type AssignReceiptOutcome,
  type PaidOutcome,
  Payments,
  type ReceiptOutcome,
} from './payments.js';

/** Enough to open the image from the panel, which asks for a new link each time (D-97). */
const RECEIPT_LINK_SECONDS = 300;

type PaymentChange =
  | { to: 'pending'; receiptMessageId: string }
  | { to: 'receipt_received'; receiptMessageId: string }
  | { to: 'paid'; paidWith: PaymentMethod; staffUserId: string };

@Injectable()
export class PostgresPayments extends Payments {
  constructor(
    private readonly orders: Orders,
    private readonly outbox: Outbox,
    private readonly alerts: PanelAlerts,
    private readonly clock: Clock,
    private readonly appLogger: AppLogger,
    /** Nobody provides it yet. Until then, asking for a receipt that is stored fails (D-96). */
    @Optional() @Inject(Bucket) private readonly bucket?: Bucket,
  ) {
    super();
  }

  async registerReceipt(
    context: RestaurantContext,
    { customerId, messageId }: { customerId: string; messageId: string },
  ): Promise<ReceiptOutcome> {
    if (!(await this.lockImage(context, messageId, customerId))) {
      throw new SafeError('El comprobante no es una imagen de ese cliente');
    }
    const order = await this.lockNewestUnpaid(context, customerId);
    if (!order) {
      return { outcome: 'no_unpaid_order' };
    }
    if (hasReceipt(order, messageId)) {
      return { outcome: 'attached', order };
    }
    const changed = await this.change(
      context,
      order,
      { to: 'receipt_received', receiptMessageId: messageId },
      { kind: 'customer' },
    );
    await this.alerts.publish(context, { kind: 'payment_receipt_received', orderId: order.id });
    return { outcome: 'attached', order: changed };
  }

  async assignReceipt(
    context: RestaurantContext,
    {
      orderId,
      messageId,
      staffUserId,
    }: { orderId: string; messageId: string; staffUserId: string },
  ): Promise<AssignReceiptOutcome> {
    const { tx, restaurantId } = context;
    const target = await tx.order.findFirst({
      where: { restaurantId, id: orderId },
      select: { customerId: true },
    });
    if (!target || !(await this.lockImage(context, messageId, target.customerId))) {
      return { outcome: 'not_found' };
    }
    const order = await lockOrder(context, this.outbox, orderId);
    if (!order) {
      return { outcome: 'not_found' };
    }
    if (order.payment.status === 'paid') {
      return { outcome: 'already_paid', order };
    }
    const by = { kind: 'staff', staffUserId } as const;
    await this.takeFromOthers(context, order, messageId, by);
    if (hasReceipt(order, messageId)) {
      return { outcome: 'attached', order };
    }
    const changed = await this.change(
      context,
      order,
      { to: 'receipt_received', receiptMessageId: messageId },
      by,
    );
    await this.alertChanged(context, orderId);
    return { outcome: 'attached', order: changed };
  }

  async markPaid(
    context: RestaurantContext,
    {
      orderId,
      paidWith,
      staffUserId,
    }: { orderId: string; paidWith: PaymentMethod; staffUserId: string },
  ): Promise<PaidOutcome> {
    const order = await lockOrder(context, this.outbox, orderId);
    if (!order) {
      return { outcome: 'not_found' };
    }
    if (order.payment.status === 'paid') {
      return { outcome: 'already_paid', order };
    }
    const by = { kind: 'staff', staffUserId } as const;
    const paid = await this.change(context, order, { to: 'paid', paidWith, staffUserId }, by);
    if (order.hold !== 'prepayment') {
      await this.alertChanged(context, orderId);
      return { outcome: 'paid', order: paid };
    }
    // The ticket gives the only alert of this change (D-78).
    const approval = await this.orders.transition(context, { orderId, by, to: 'confirmed' });
    if (approval.outcome !== 'changed') {
      throw new SafeError('El pedido solo esperaba su pago y no se pudo aprobar');
    }
    return { outcome: 'paid', order: approval.order };
  }

  async listReceivables(context: RestaurantContext): Promise<Order[]> {
    const isOwed = Prisma.sql`o.status = 'delivered' AND o.payment_status <> 'paid'`;
    // Without a limit: an order that is not in the list is money that nobody asks for.
    const newestFirst = await readOrders(context, isOwed, null);
    return newestFirst.reverse();
  }

  async receiptUrl(context: RestaurantContext, orderId: string): Promise<string | null> {
    const { tx, restaurantId } = context;
    const order = await tx.order.findFirst({
      where: { restaurantId, id: orderId },
      select: { receiptMessage: { select: { mediaKey: true } } },
    });
    const key = order?.receiptMessage?.mediaKey ?? null;
    if (key === null) {
      return null;
    }
    if (!this.bucket) {
      throw new SafeError('Ningún proceso tiene todavía un bucket conectado');
    }
    const url = await this.bucket.signedUrl({
      restaurantId,
      key,
      expiresInSeconds: RECEIPT_LINK_SECONDS,
    });
    if (url === undefined) {
      this.log.error('El archivo de un comprobante no es de su restaurante', {
        restaurant_id: restaurantId,
        order_id: orderId,
      });
    }
    return url ?? null;
  }

  /**
   * Locks the conversation of the image, if it is one that this customer sent. Whoever gives an
   * image to an order holds it, so two people never leave the same receipt in two unpaid orders.
   */
  private async lockImage(
    context: RestaurantContext,
    messageId: string,
    customerId: string,
  ): Promise<boolean> {
    const { tx, restaurantId } = context;
    const image = await tx.message.findFirst({
      where: {
        restaurantId,
        id: messageId,
        author: 'customer',
        kind: 'image',
        conversation: { customerId },
      },
      select: { conversationId: true },
    });
    if (!image) {
      return false;
    }
    await this.outbox.lockConversation(context, image.conversationId);
    return true;
  }

  /**
   * An order may hang from an older conversation than the image, and then somebody may pay it before
   * it is locked. In that case it looks again: a paid or stopped order never comes back.
   */
  private async lockNewestUnpaid(
    context: RestaurantContext,
    customerId: string,
  ): Promise<Order | null> {
    const { tx, restaurantId } = context;
    for (;;) {
      const newest = await tx.order.findFirst({
        where: {
          restaurantId,
          customerId,
          paymentStatus: { not: 'paid' },
          status: { notIn: ['cancelled', 'rejected'] },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      if (!newest) {
        return null;
      }
      const order = await lockOrder(context, this.outbox, newest.id);
      if (order && order.payment.status !== 'paid' && !isStopped(order.status)) {
        return order;
      }
    }
  }

  /** The unpaid orders that had the image go back to pending. A paid one keeps it. */
  private async takeFromOthers(
    context: RestaurantContext,
    { id }: Order,
    messageId: string,
    by: OrderActor,
  ): Promise<void> {
    const { tx, restaurantId } = context;
    const others = await tx.order.findMany({
      where: {
        restaurantId,
        receiptMessageId: messageId,
        paymentStatus: 'receipt_received',
        id: { not: id },
      },
      select: { id: true },
    });
    for (const other of others) {
      const order = await lockOrder(context, this.outbox, other.id);
      if (order && hasReceipt(order, messageId)) {
        await this.change(context, order, { to: 'pending', receiptMessageId: messageId }, by);
        await this.alertChanged(context, order.id);
      }
    }
  }

  /** The only place that changes the payment of an order, which the caller already locked. */
  private async change(
    context: RestaurantContext,
    order: Order,
    change: PaymentChange,
    by: OrderActor,
  ): Promise<Order> {
    const now = this.clock.now();
    await context.tx.order.update({
      where: whereUnchanged(context, order),
      data: { paymentStatus: change.to, updatedAt: now, ...columnsOf(change, now) },
      select: { id: true },
    });
    await recordEvent(context, order.id, {
      kind: 'payment',
      by,
      at: now,
      from: order.payment.status,
      to: change.to,
      detail:
        change.to === 'paid'
          ? {
              paidWith: change.paidWith,
              // It was stopped before anyone saw the money, which goes back too (D-23).
              ...(isStopped(order.status) && { refundDue: order.total }),
            }
          : { receiptMessageId: change.receiptMessageId },
    });
    this.log.info('Cambió el pago de un pedido', {
      ...fieldsOf(context, order),
      staff_user_id: by.kind === 'staff' ? by.staffUserId : undefined,
      message_id: change.to === 'paid' ? undefined : change.receiptMessageId,
      status: change.to,
    });
    return readChanged(context, order.id);
  }

  private alertChanged(context: RestaurantContext, orderId: string): Promise<void> {
    return this.alerts.publish(context, { kind: 'order_changed', orderId });
  }

  private get log(): AppLogger {
    return this.appLogger.for(PostgresPayments.name);
  }
}

function columnsOf(change: PaymentChange, now: Date) {
  switch (change.to) {
    case 'pending':
      return { receiptMessageId: null };
    case 'receipt_received':
      return { receiptMessageId: change.receiptMessageId };
    case 'paid':
      return { paidWith: change.paidWith, paidAt: now, paidByStaffUserId: change.staffUserId };
  }
}

function hasReceipt({ payment }: Order, messageId: string): boolean {
  return payment.status === 'receipt_received' && payment.receiptMessageId === messageId;
}
