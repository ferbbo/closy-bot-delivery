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

/** What the screen of the kitchen shows of a ticket, besides its order. */
export interface TicketState {
  orderId: string;
  publishedAt: Date;
  /** Its last change, always later than what anyone saw before. `markSeen` asks for it. */
  updatedAt: Date;
  /** The last one who saw it, maybe before its last change. */
  seen: { staffUserId: string; at: Date } | null;
  /** Nobody has seen it as it is now: the screen keeps calling. */
  isPending: boolean;
}

export interface SeenTicket {
  orderId: string;
  /** The `updatedAt` that the screen showed: a change in between is one that nobody saw (D-61). */
  version: Date;
  staffUserId: string;
}

export interface SeenOutcome {
  outcome:
    | 'seen'
    /** Somebody saw that version before: it stays as it was. */
    | 'already_seen'
    /** It changed after what the screen showed, so it is still pending. */
    | 'outdated'
    | 'not_found';
}

/**
 * All of it works inside the transaction it receives. Only `orders` publishes and updates; the
 * panel reads the states and marks what was seen.
 */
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

  /** Without the orders that have no ticket, and in no particular order. */
  abstract statesOf(context: RestaurantContext, orderIds: string[]): Promise<TicketState[]>;

  /** Of two at once, the first one is who saw it. It alerts the panel, for the others to stop. */
  abstract markSeen(context: RestaurantContext, seen: SeenTicket): Promise<SeenOutcome>;
}
