import type { RestaurantContext } from '../../platform/database/database.js';
import { Prisma } from '../../platform/database/generated/client.js';
import type { OrderStatus, PaymentStatus } from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import type { Outbox } from '../outbox/outbox.js';
import { readOrders } from './order-rows.js';
import type { Order, OrderActor } from './orders.js';

/** What `PostgresOrders` and `PostgresPayments` do in the same way to change an order. */

export type OrderEvent = {
  by: OrderActor;
  at: Date;
  /** Without texts of the customer: this table is append-only (D-92). */
  detail: Prisma.InputJsonObject;
} & (
  | { kind: 'transition'; from: OrderStatus | null; to: OrderStatus }
  | { kind: 'modification' }
  | { kind: 'payment'; from: PaymentStatus; to: PaymentStatus }
);

/**
 * The conversation and then the order (D-71): what is read next stays true until the transaction
 * ends. Null if there is no such order, or if it is not of that customer.
 */
export async function lockOrder(
  context: RestaurantContext,
  outbox: Outbox,
  orderId: string,
  owner?: { onlyOf: string },
): Promise<Order | null> {
  const { tx, restaurantId } = context;
  const found = await tx.order.findFirst({
    where: { restaurantId, id: orderId },
    select: { conversationId: true, customerId: true },
  });
  if (!found || (owner && found.customerId !== owner.onlyOf)) {
    return null;
  }
  await outbox.lockConversation(context, found.conversationId);
  await tx.$queryRaw`
    SELECT id FROM orders
    WHERE restaurant_id = ${restaurantId}::uuid AND id = ${orderId}::uuid
    FOR NO KEY UPDATE`;
  return readChanged(context, orderId);
}

export async function findOrder(
  context: RestaurantContext,
  orderId: string,
): Promise<Order | null> {
  const [order] = await readOrders(context, Prisma.sql`o.id = ${orderId}::uuid`, 1);
  return order ?? null;
}

/** The order that this transaction holds or has just written. */
export async function readChanged(context: RestaurantContext, orderId: string): Promise<Order> {
  const order = await findOrder(context, orderId);
  if (!order) {
    throw new SafeError('El pedido que se está cambiando ya no existe');
  }
  return order;
}

/** The order as it was read: with another status or another payment, nothing is changed. */
export function whereUnchanged(
  { restaurantId }: RestaurantContext,
  { id, status, payment }: Order,
) {
  return { restaurantId_id: { restaurantId, id }, status, paymentStatus: payment.status };
}

export async function recordEvent(
  { tx, restaurantId }: RestaurantContext,
  orderId: string,
  event: OrderEvent,
): Promise<void> {
  const { kind, by, at, detail } = event;
  await tx.orderEvent.create({
    data: {
      restaurantId,
      orderId,
      kind,
      ...(event.kind === 'transition' && { fromStatus: event.from, toStatus: event.to }),
      ...(event.kind === 'payment' && {
        fromPaymentStatus: event.from,
        toPaymentStatus: event.to,
      }),
      detail,
      actor: by.kind,
      staffUserId: by.kind === 'staff' ? by.staffUserId : null,
      createdAt: at,
    },
    select: { id: true },
  });
}

/** What identifies an order in the logs. */
export function fieldsOf({ restaurantId }: RestaurantContext, { id, conversationId }: Order) {
  return { restaurant_id: restaurantId, conversation_id: conversationId, order_id: id };
}
