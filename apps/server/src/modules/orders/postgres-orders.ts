import { Injectable } from '@nestjs/common';

import { type PanelAlert, PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import { Clock } from '../../platform/clock/clock.js';
import { RECENT_ORDERS_LIMIT } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { Prisma } from '../../platform/database/generated/client.js';
import type { OrderStatus, PrepaymentPolicy } from '../../platform/database/generated/enums.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { Kitchen, type KitchenTicket } from '../kitchen/kitchen.js';
import { type MessageOrigin, Outbox } from '../outbox/outbox.js';
import {
  fieldsOf,
  findOrder,
  lockOrder,
  readChanged,
  recordEvent,
  whereUnchanged,
} from './order-changes.js';
import { newOrderCode, ORDER_CODE_ATTEMPTS } from './order-code.js';
import { ENDED_STATUSES, initialStatusOf, isStopped, mayMove } from './order-lifecycle.js';
import { confirmedText, modifiedText, stoppedText, waitingText } from './order-messages.js';
import { type CreationDetail, readOrders } from './order-rows.js';
import {
  assertTransitionReason,
  type CreateOutcome,
  type ModifyOutcome,
  type NewOrder,
  type Order,
  type OrderActor,
  type OrderItem,
  type OrderModification,
  Orders,
  totalsOf,
  type TransitionOutcome,
  type TransitionRequest,
} from './orders.js';

interface Move {
  to: OrderStatus;
  by: OrderActor;
  /** Only when a person stops the order: the customer reads it. */
  reason: string | null;
}

@Injectable()
export class PostgresOrders extends Orders {
  constructor(
    private readonly kitchen: Kitchen,
    private readonly outbox: Outbox,
    private readonly alerts: PanelAlerts,
    private readonly clock: Clock,
    private readonly appLogger: AppLogger,
  ) {
    super();
  }

  async create(context: RestaurantContext, order: NewOrder): Promise<CreateOutcome> {
    const { tx, restaurantId } = context;
    const { conversationId, content, takenBy } = order;
    const { total } = totalsOf(content);
    await this.outbox.lockConversation(context, conversationId);
    const { manualApprovalThreshold: approvalThreshold, prepaymentPolicy } =
      await tx.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { manualApprovalThreshold: true, prepaymentPolicy: true },
      });
    const detail: CreationDetail = {
      prepaymentDemanded: await this.demandsPrepayment(context, prepaymentPolicy, order),
    };
    const status = initialStatusOf({ total, approvalThreshold, ...detail });
    const inserted = await this.insert(context, order, status);
    if ('existing' in inserted) {
      return { outcome: 'already_created', order: inserted.existing };
    }
    const { orderId } = inserted;
    await this.writeItems(context, orderId, content.items);
    const by: OrderActor = takenBy.kind === 'staff' ? takenBy : { kind: 'system' };
    await recordEvent(context, orderId, {
      kind: 'transition',
      by,
      at: this.clock.now(),
      from: null,
      to: status,
      detail,
    });
    const created = await readChanged(context, orderId);
    const turn = takenBy.kind === 'bot' ? takenBy.turn : null;
    if (status === 'confirmed') {
      await this.confirmed(context, created, turn);
    } else {
      if (turn) {
        await this.write(context, created, turn, waitingText(created));
      }
      await this.alert(context, 'order_awaits_approval', created);
    }
    this.log.info('Se creó un pedido', {
      ...fieldsOf(context, created),
      turn_id: turn?.turnId,
      status,
    });
    return { outcome: 'created', order: created };
  }

  async modify(
    context: RestaurantContext,
    { orderId, customerId, content, turn }: OrderModification,
  ): Promise<ModifyOutcome> {
    const { tx, restaurantId } = context;
    const { subtotal, total } = totalsOf(content);
    const order = await lockOrder(context, this.outbox, orderId, { onlyOf: customerId });
    if (!order) {
      return { outcome: 'not_found' };
    }
    const { modificationBlock, modificationLimit } = order;
    const isOverLimit = modificationLimit !== null && total > modificationLimit;
    const reason = modificationBlock ?? (isOverLimit ? 'over_limit' : null);
    if (reason !== null) {
      return { outcome: 'blocked', reason, order };
    }
    await tx.order.update({
      where: whereUnchanged(context, order),
      data: {
        address: content.address,
        deliveryZoneId: content.deliveryZoneId,
        deliveryFee: content.deliveryFee,
        paymentMethod: content.paymentMethod,
        subtotal,
        total,
        updatedAt: this.clock.now(),
      },
      select: { id: true },
    });
    await tx.orderItem.deleteMany({ where: { restaurantId, orderId } });
    await this.writeItems(context, orderId, content.items);
    await recordEvent(context, orderId, {
      kind: 'modification',
      by: { kind: 'customer' },
      at: this.clock.now(),
      detail: { fromTotal: order.total, toTotal: total },
    });
    const modified = await readChanged(context, orderId);
    const { updated } = await this.kitchen.update(context, ticketOf(modified));
    if (!updated) {
      await this.alert(context, 'order_changed', modified);
    }
    await this.write(context, modified, turn, modifiedText(modified));
    this.log.info('El cliente modificó un pedido', {
      ...fieldsOf(context, modified),
      turn_id: turn.turnId,
      status: modified.status,
    });
    return { outcome: 'modified', order: modified };
  }

  async transition(
    context: RestaurantContext,
    request: TransitionRequest,
  ): Promise<TransitionOutcome> {
    const { orderId, by } = request;
    if (by.kind === 'customer') {
      const order = await lockOrder(context, this.outbox, orderId, { onlyOf: by.customerId });
      if (!order) {
        return { outcome: 'not_found' };
      }
      if (order.cancellationBlock !== null) {
        const outcome = order.cancellationBlock === 'paid' ? 'paid' : 'not_allowed';
        return { outcome, order };
      }
      const move = { to: request.to, by: { kind: 'customer' }, reason: null } as const;
      return { outcome: 'changed', order: await this.enter(context, order, move) };
    }
    const reason = 'reason' in request ? readReason(request.reason) : null;
    const order = await lockOrder(context, this.outbox, orderId);
    if (!order) {
      return { outcome: 'not_found' };
    }
    return order.staffMoves.includes(request.to)
      ? {
          outcome: 'changed',
          order: await this.enter(context, order, { to: request.to, by, reason }),
        }
      : { outcome: 'not_allowed', order };
  }

  get(context: RestaurantContext, orderId: string): Promise<Order | null> {
    return findOrder(context, orderId);
  }

  async getByCart(context: RestaurantContext, cartId: string): Promise<Order | null> {
    const [order] = await readOrders(context, Prisma.sql`o.cart_id = ${cartId}::uuid`, 1);
    return order ?? null;
  }

  listOfCustomer(context: RestaurantContext, customerId: string): Promise<Order[]> {
    const isTheirs = Prisma.sql`o.customer_id = ${customerId}::uuid`;
    return readOrders(context, isTheirs, RECENT_ORDERS_LIMIT);
  }

  async listForPanel(
    context: RestaurantContext,
    { changedSince }: { changedSince: Date },
  ): Promise<Order[]> {
    const isWanted = Prisma.sql`(
      NOT o.status = ANY(${ENDED_STATUSES}::order_status[])
      OR o.updated_at >= ${changedSince.toISOString()}::timestamptz
    )`;
    // Without a limit: an order that is not in the list is one that nobody prepares.
    return (await readOrders(context, isWanted, null)).reverse();
  }

  /** Only for the tests, which need two orders to choose the same one. */
  protected newCode(attempt: number): string {
    return newOrderCode(attempt);
  }

  /** Decided once, when the order is created (D-79). */
  private async demandsPrepayment(
    { tx, restaurantId }: RestaurantContext,
    policy: PrepaymentPolicy,
    { customerId, content }: NewOrder,
  ): Promise<boolean> {
    switch (policy) {
      case 'never':
        return false;
      case 'transfer_only':
        return content.paymentMethod !== 'cash';
      case 'new_customers':
        return (
          (await tx.order.findFirst({
            where: { restaurantId, customerId, status: 'delivered' },
            select: { id: true },
          })) === null
        );
    }
  }

  /**
   * The unique keys decide, without an error that would undo what the transaction already did. Two
   * of them can collide, and only the one of the cart means that the order already exists.
   */
  private async insert(
    context: RestaurantContext,
    { cartId, conversationId, customerId, content, takenBy }: NewOrder,
    status: OrderStatus,
  ): Promise<{ orderId: string } | { existing: Order }> {
    const { tx, restaurantId } = context;
    const now = this.clock.now();
    for (let attempt = 0; attempt < ORDER_CODE_ATTEMPTS; attempt += 1) {
      const [created] = await tx.order.createManyAndReturn({
        data: {
          restaurantId,
          code: this.newCode(attempt),
          cartId,
          conversationId,
          customerId,
          status,
          address: content.address,
          deliveryZoneId: content.deliveryZoneId,
          deliveryFee: content.deliveryFee,
          paymentMethod: content.paymentMethod,
          ...totalsOf(content),
          takenBy: takenBy.kind,
          createdAt: now,
          updatedAt: now,
        },
        skipDuplicates: true,
        select: { id: true },
      });
      if (created) {
        return { orderId: created.id };
      }
      const existing = await this.getByCart(context, cartId);
      if (existing) {
        if (existing.customerId !== customerId) {
          throw new SafeError('El carrito ya es un pedido de otro cliente');
        }
        return { existing };
      }
    }
    throw new SafeError('No se encontró un código libre para el pedido');
  }

  /**
   * The only place that changes the status of an order. It demands the one that the caller saw:
   * the lock keeps it, and without the lock this fails instead of repeating what someone else did.
   */
  private async enter(
    context: RestaurantContext,
    order: Order,
    { to, by, reason }: Move,
  ): Promise<Order> {
    if (!mayMove(order.status, to, by.kind)) {
      throw new SafeError('Ese cambio de estado del pedido no está en la tabla');
    }
    const now = this.clock.now();
    await context.tx.order.update({
      where: whereUnchanged(context, order),
      data: { status: to, updatedAt: now },
      select: { id: true },
    });
    await recordEvent(context, order.id, {
      kind: 'transition',
      by,
      at: now,
      from: order.status,
      to,
      detail: {
        ...(reason !== null && { reason }),
        // It stays paid: this is what says that the money goes back (D-23).
        ...(isStopped(to) && order.payment.status === 'paid' && { refundDue: order.total }),
      },
    });
    const changed = await readChanged(context, order.id);
    const notice: MessageOrigin = { kind: 'order_notice', orderId: order.id, status: to };
    if (to === 'confirmed') {
      await this.confirmed(context, changed, notice);
    } else {
      if (isStopped(to) && reason !== null) {
        await this.write(context, changed, notice, stoppedText(changed, to, reason));
      }
      const byCustomer = by.kind === 'customer';
      await this.alert(
        context,
        byCustomer ? 'order_cancelled_by_customer' : 'order_changed',
        changed,
      );
    }
    this.log.info('Un pedido cambió de estado', {
      ...fieldsOf(context, changed),
      staff_user_id: by.kind === 'staff' ? by.staffUserId : undefined,
      status: to,
    });
    return changed;
  }

  /** The only place that publishes a ticket, which alerts the panel. */
  private async confirmed(
    context: RestaurantContext,
    order: Order,
    turn: MessageOrigin | null,
  ): Promise<void> {
    await this.kitchen.publish(context, ticketOf(order));
    const notice = { kind: 'order_notice', orderId: order.id, status: 'confirmed' } as const;
    await this.write(context, order, turn ?? notice, confirmedText(order));
  }

  private async writeItems(
    { tx, restaurantId }: RestaurantContext,
    orderId: string,
    items: OrderItem[],
  ): Promise<void> {
    await tx.orderItem.createMany({
      data: items.map(({ productId, name, unitPrice, quantity, modifiers, notes }, position) => ({
        restaurantId,
        orderId,
        position,
        productId,
        name,
        unitPrice,
        quantity,
        modifiers,
        notes,
      })),
    });
  }

  private async write(
    context: RestaurantContext,
    { conversationId }: Order,
    origin: MessageOrigin,
    text: string,
  ): Promise<void> {
    await this.outbox.enqueue(context, { conversationId, text, origin });
  }

  private alert(
    context: RestaurantContext,
    kind: Extract<
      PanelAlert['kind'],
      'order_awaits_approval' | 'order_cancelled_by_customer' | 'order_changed'
    >,
    { id }: Order,
  ): Promise<void> {
    return this.alerts.publish(context, { kind, orderId: id });
  }

  private get log(): AppLogger {
    return this.appLogger.for(PostgresOrders.name);
  }
}

/**
 * In one line, because the customer reads it inside a notice. It also drops what Postgres does not
 * store and the marks that reverse what is read after them.
 */
function readReason(written: string): string {
  const reason = written.replace(/[\s\p{Cc}\p{Cs}\p{Bidi_Control}]+/gu, ' ').trim();
  // One of only invisible characters says nothing, like an empty one.
  assertTransitionReason(/[^\s\p{C}]/u.test(reason) ? reason : '');
  return reason;
}

function ticketOf(order: Order): KitchenTicket {
  return {
    orderId: order.id,
    orderCode: order.code,
    items: order.items.map(({ name, quantity, modifiers, notes }) => ({
      name,
      quantity,
      modifiers: modifiers.map((modifier) => modifier.name),
      notes,
    })),
    address: order.address,
    total: order.total,
    paymentMethod: order.paymentMethod,
  };
}
