import type { RestaurantContext } from '../../platform/database/database.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import type { Order } from './orders.js';

export type ReceiptOutcome =
  | { outcome: 'attached'; order: Order }
  /** Nothing to pay, among the orders that were neither cancelled nor rejected. */
  | { outcome: 'no_unpaid_order' };

export type AssignReceiptOutcome =
  | { outcome: 'attached'; order: Order }
  | { outcome: 'already_paid'; order: Order }
  /** No such order in this restaurant, or the message is not an image of its customer. */
  | { outcome: 'not_found' };

export type PaidOutcome =
  /** The order may have been approved too: its status says so. */
  | { outcome: 'paid'; order: Order }
  /** The order says who marked it, when and with what (T-39). */
  | { outcome: 'already_paid'; order: Order }
  | { outcome: 'not_found' };

/**
 * The payment of an order, apart from its life cycle (D-17). Same rules as `Orders`: the
 * transaction it receives, the conversation locked before the order, a row in the history and a
 * single alert for each change.
 */
export abstract class Payments {
  /**
   * An image of the customer goes to their newest unpaid order, also if it was delivered (F-25). A
   * newer image replaces the one it had. It never means that the money arrived.
   */
  abstract registerReceipt(
    context: RestaurantContext,
    receipt: { customerId: string; messageId: string },
  ): Promise<ReceiptOutcome>;

  /**
   * The panel chooses another order for a receipt. The unpaid one that had it goes back to pending;
   * a paid one keeps it, because one transfer may pay two orders.
   */
  abstract assignReceipt(
    context: RestaurantContext,
    assignment: { orderId: string; messageId: string; staffUserId: string },
  ): Promise<AssignReceiptOutcome>;

  /**
   * At any moment and in any status. An order held only for its payment is also approved, by the
   * same transition as always (D-22).
   */
  abstract markPaid(
    context: RestaurantContext,
    payment: { orderId: string; paidWith: PaymentMethod; staffUserId: string },
  ): Promise<PaidOutcome>;

  /** Delivered and not paid, from the oldest order. */
  abstract listReceivables(context: RestaurantContext): Promise<Order[]>;

  /**
   * A link to the image that expires. Null if the order has no receipt, if its file is not stored,
   * or if any of them is of another restaurant (T-36).
   */
  abstract receiptUrl(context: RestaurantContext, orderId: string): Promise<string | null>;
}
