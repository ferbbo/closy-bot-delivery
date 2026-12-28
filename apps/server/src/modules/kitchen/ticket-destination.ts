import type { RestaurantContext } from '../../platform/database/database.js';
import type { KitchenDestination } from '../../platform/database/generated/enums.js';
import type { KitchenTicket } from './kitchen.js';

/**
 * Where the tickets of the kitchen go: the panel today, a POS later (D-06). `PostgresKitchen` keeps
 * the ticket and makes sure it is only one, so a destination only has to hand it over (D-60).
 *
 * It runs inside the transaction that changes the order, so it never calls an external service: a
 * destination that needs one leaves the work written, for someone to do it after the commit. If it
 * fails, everything is undone: an order is never confirmed without its ticket.
 */
export abstract class TicketDestination {
  abstract readonly kind: KitchenDestination;

  /** A new ticket. It is called once per order. */
  abstract published(context: RestaurantContext, ticket: KitchenTicket): Promise<void>;

  /** The order of a ticket already published changed. */
  abstract updated(context: RestaurantContext, ticket: KitchenTicket): Promise<void>;

  /** Somebody saw the ticket as it is now. */
  abstract seen(context: RestaurantContext, orderId: string): Promise<void>;
}
