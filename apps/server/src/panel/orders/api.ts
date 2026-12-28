import type { OrderView } from '../api/orders.js';

/** An order as the kitchen and whoever delivers it work with it. */
export interface OrderCard {
  order: OrderView;
  /** Since the customer ordered, by the clock of the `api`: the one of a tablet may be wrong. */
  waitedMs: number;
  /** Null until it is confirmed. A cancelled order keeps the one it had. */
  ticket: TicketView | null;
}

export interface TicketView {
  /** Which version this is: marking it as seen says it back (D-143). */
  version: string;
  /**
   * Nobody has seen it as it is now, and the order goes on: the screen keeps calling. The ticket of
   * an order that ended calls nobody, even if it was never seen.
   */
  isCalling: boolean;
  /** The last one who saw it, maybe before its last change. */
  lastSeen: { byName: string; at: string } | null;
}

/** The image that the customer sent, and which other orders of theirs it could be of (F-25). */
export interface ReceiptView {
  /** It expires in 5 minutes. Null if its file is not stored. */
  url: string | null;
  /** From the newest. */
  assignableTo: OrderView[];
}
