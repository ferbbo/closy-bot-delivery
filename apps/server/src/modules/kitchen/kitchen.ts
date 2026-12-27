import type { RestaurantContext } from '../../platform/database/database.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';

/**
 * What the kitchen needs to prepare an order (F-09). `orders` hands it over complete, because the
 * kitchen does not read its tables and a POS will need more than the identifier (D-06).
 */
export interface KitchenTicket {
  orderId: string;
  orderCode: string;
  items: KitchenTicketItem[];
  address: string;
  /** In pesos, already calculated by `orders`. */
  total: number;
  paymentMethod: PaymentMethod;
}

export interface KitchenTicketItem {
  name: string;
  quantity: number;
  /** Names of the chosen variants and additions. */
  modifiers: string[];
  /** Text of the customer: it is data, and whoever shows it escapes it. */
  notes: string;
}

/** Both work inside the transaction they receive. Only `orders` calls them. */
export abstract class Kitchen {
  /**
   * Publishes the ticket and alerts the panel. An order has one ticket: publishing it again does
   * nothing, and returns `created: false`.
   */
  abstract publish(
    context: RestaurantContext,
    ticket: KitchenTicket,
  ): Promise<{ created: boolean }>;

  /**
   * The order changed (F-23): the same ticket shows the change, and the panel is alerted. If the
   * order never reached the kitchen it does nothing, and returns `updated: false`.
   */
  abstract update(context: RestaurantContext, ticket: KitchenTicket): Promise<{ updated: boolean }>;
}
