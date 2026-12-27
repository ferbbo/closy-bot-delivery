import type { RestaurantContext } from '../../platform/database/database.js';
import type { EscalationReason } from '../escalation/escalation.js';
import type { TurnOrigin } from '../outbox/outbox.js';
import type { TurnChanges, TurnEnding } from './agent.js';

export interface TurnToApply {
  conversationId: string;
  customerId: string;
  origin: TurnOrigin;
  ending: TurnEnding;
  changes: TurnChanges;
}

export type ApplyOutcome =
  | {
      outcome: 'applied';
      /** True if `orders` already wrote the message of this turn: nobody writes another. */
      answered: boolean;
      /** Something that was just applied needs a person, such as an order that is too large. */
      escalation: EscalationReason | null;
    }
  /**
   * Something changed since the tools looked at it: a price, a dish, or the order that the customer
   * wanted to cancel. The transaction has to be undone, and the turn repeated.
   */
  | { outcome: 'outdated' };

/**
 * Writes what the agent prepared, inside the transaction that closes the turn. Whoever calls it
 * checked its lease before, so the conversation is already locked. It saves the cart or places the
 * order, and cancels; it neither answers nor escalates on its own.
 */
export abstract class TurnEffects {
  abstract apply(context: RestaurantContext, turn: TurnToApply): Promise<ApplyOutcome>;
}
