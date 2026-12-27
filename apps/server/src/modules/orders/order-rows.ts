import { z } from 'zod';

import type { RestaurantContext } from '../../platform/database/database.js';
import { Prisma } from '../../platform/database/generated/client.js';
import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  TakenBy,
} from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { rulesOf } from './order-lifecycle.js';
import { chosenModifiersSchema, type Order, type OrderActor, type OrderPayment } from './orders.js';

/** Detail of the first event of an order: the only place where this is stored (D-79). */
export const creationDetailSchema = z.object({ prepaymentDemanded: z.boolean() });

export type CreationDetail = z.infer<typeof creationDetailSchema>;

const itemsSchema = z.array(
  z.object({
    productId: z.guid(),
    name: z.string(),
    unitPrice: z.int(),
    quantity: z.int(),
    modifiers: chosenModifiersSchema,
    notes: z.string(),
  }),
);

const transitionSchema = z.object({
  actor: z.enum(['system', 'customer', 'staff']),
  staffUserId: z.guid().nullable(),
  at: z.coerce.date(),
  detail: z.unknown(),
});

/** From the oldest. The first one created the order. */
const transitionsSchema = z.tuple([transitionSchema], transitionSchema);

interface OrderRow {
  id: string;
  code: string;
  cartId: string;
  conversationId: string;
  customerId: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  address: string;
  deliveryZoneId: string;
  deliveryFee: number;
  subtotal: number;
  total: number;
  takenBy: TakenBy;
  paymentStatus: PaymentStatus;
  paidWith: PaymentMethod | null;
  paidAt: Date | null;
  paidByStaffUserId: string | null;
  receiptMessageId: string | null;
  createdAt: Date;
  approvalThreshold: number;
  items: unknown;
  transitions: unknown;
}

/**
 * The orders of the restaurant that meet the condition, about `o`, from the newest. Null is all of
 * them. A single statement on purpose: with one for each table, a change in between would mix the dishes of an
 * order with the total of another moment.
 */
export async function readOrders(
  { tx, restaurantId }: RestaurantContext,
  condition: Prisma.Sql,
  limit: number | null,
): Promise<Order[]> {
  const rows = await tx.$queryRaw<OrderRow[]>`
    SELECT o.id, o.code, o.cart_id AS "cartId", o.conversation_id AS "conversationId",
      o.customer_id AS "customerId", o.status, o.payment_method AS "paymentMethod", o.address,
      o.delivery_zone_id AS "deliveryZoneId", o.delivery_fee AS "deliveryFee", o.subtotal, o.total,
      o.taken_by AS "takenBy", o.payment_status AS "paymentStatus", o.paid_with AS "paidWith",
      o.paid_at AS "paidAt", o.paid_by_staff_user_id AS "paidByStaffUserId",
      o.receipt_message_id AS "receiptMessageId", o.created_at AS "createdAt",
      r.manual_approval_threshold AS "approvalThreshold",
      (
        SELECT json_agg(json_build_object(
          'productId', i.product_id, 'name', i.name, 'unitPrice', i.unit_price,
          'quantity', i.quantity, 'modifiers', i.modifiers, 'notes', i.notes
        ) ORDER BY i.position)
        FROM order_items i WHERE i.restaurant_id = o.restaurant_id AND i.order_id = o.id
      ) AS items,
      (
        SELECT json_agg(json_build_object(
          'actor', e.actor, 'staffUserId', e.staff_user_id, 'at', e.created_at, 'detail', e.detail
        ) ORDER BY e.sequence)
        FROM order_events e
        WHERE e.restaurant_id = o.restaurant_id AND e.order_id = o.id AND e.kind = 'transition'
      ) AS transitions
    FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
    WHERE o.restaurant_id = ${restaurantId}::uuid AND ${condition}
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT ${limit}::int`;
  return rows.map(orderOf);
}

function orderOf(row: OrderRow): Order {
  const items = itemsSchema.safeParse(row.items);
  const transitions = transitionsSchema.safeParse(row.transitions);
  if (!items.success || !transitions.success) {
    throw new SafeError('Un pedido guardado no tiene platos o historial válidos');
  }
  const [first] = transitions.data;
  const last = transitions.data.at(-1) ?? first;
  const creation = creationDetailSchema.safeParse(first.detail);
  if (!creation.success) {
    throw new SafeError('Un pedido guardado no dice si exige pago anticipado');
  }
  return {
    id: row.id,
    code: row.code,
    cartId: row.cartId,
    conversationId: row.conversationId,
    customerId: row.customerId,
    createdAt: row.createdAt,
    takenBy: row.takenBy,
    status: row.status,
    items: items.data,
    address: row.address,
    deliveryZoneId: row.deliveryZoneId,
    deliveryFee: row.deliveryFee,
    paymentMethod: row.paymentMethod,
    subtotal: row.subtotal,
    total: row.total,
    payment: paymentOf(row),
    lastTransition: { by: actorOf(last), at: last.at },
    ...rulesOf({ ...row, ...creation.data }),
  };
}

function actorOf({ actor, staffUserId }: z.infer<typeof transitionSchema>): OrderActor {
  if (actor !== 'staff') {
    return { kind: actor };
  }
  if (staffUserId === null) {
    throw new SafeError('Un cambio de un pedido no dice qué encargado lo hizo');
  }
  return { kind: 'staff', staffUserId };
}

function paymentOf(row: OrderRow): OrderPayment {
  const { paymentStatus: status, receiptMessageId, paidWith, paidAt, paidByStaffUserId } = row;
  if (status === 'pending') {
    return { status };
  }
  if (status === 'receipt_received' && receiptMessageId !== null) {
    return { status, receiptMessageId };
  }
  if (status === 'paid' && paidWith !== null && paidAt !== null && paidByStaffUserId !== null) {
    return { status, receiptMessageId, paidWith, paidAt, paidByStaffUserId };
  }
  throw new SafeError('El pago guardado de un pedido no está completo');
}
