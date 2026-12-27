import { z } from 'zod';

import type { RestaurantContext } from '../../platform/database/database.js';
import type { TurnOrigin } from '../outbox/outbox.js';

/** Why a person has to attend. The panel shows it; it is stored in `conversations`. */
export const escalationReasonSchema = z.enum([
  'customer_request',
  /** Two turns in a row without moving forward. */
  'stalled',
  /** Insults, complaints or refunds. */
  'sensitive_topic',
  /** Outside the zones, and the customer wants to talk to the restaurant. */
  'out_of_coverage',
  'large_order',
  /** They want to change or cancel an order that is already in the kitchen. */
  'order_in_preparation',
  /** They want to change or cancel an order with a payment on its way or done. */
  'order_with_payment',
  /** Too many turns or tokens in this conversation. */
  'limit_reached',
  /** The turn failed three times, or no model answers (F-27). */
  'system_failure',
]);

export type EscalationReason = z.infer<typeof escalationReasonSchema>;

export type Attention =
  | { mode: 'bot' }
  | {
      mode: 'human';
      /** Null when a person took the conversation on their own. */
      reason: EscalationReason | null;
      /** Null while nobody has taken it. */
      staffUserId: string | null;
    };

export interface EscalationRequest {
  conversationId: string;
  reason: EscalationReason;
  /**
   * What the customer reads, as the answer of that turn. Without a text, a fixed one.
   * Null when something else already answers the turn, such as the order that was just created.
   */
  notice: { turn: TurnOrigin; text: string | null } | null;
}

/** Somebody of the panel, from their session, and the conversation they chose. */
export interface StaffRequest {
  conversationId: string;
  staffUserId: string;
}

export type TakeOutcome =
  /** Also when that person already had it. */
  | { outcome: 'taken' }
  | { outcome: 'taken_by_other'; staffUserId: string }
  /** This restaurant has no such conversation, or it is closed. */
  | { outcome: 'not_found' };

export type ReleaseOutcome =
  { outcome: 'released' } | { outcome: 'already_with_bot' } | { outcome: 'not_found' };

/**
 * Who attends a conversation. All of it works inside the transaction it receives.
 *
 * Passing it to a person drops its pending turn and the lease of the one running: that turn can no
 * longer close, so the bot is quiet from that moment (D-18). Whoever escalates while closing a turn
 * checks its own lease before.
 */
export abstract class Escalation {
  /** Null if this restaurant has no such conversation. */
  abstract attentionOf(
    context: RestaurantContext,
    conversationId: string,
  ): Promise<Attention | null>;

  /**
   * Pauses the bot, tells the customer and alerts the panel. If a person is already in charge it
   * does nothing, and returns `escalated: false`: there is a single notice.
   */
  abstract escalate(
    context: RestaurantContext,
    request: EscalationRequest,
  ): Promise<{ escalated: boolean }>;

  /** Somebody of the panel takes it, escalated or not. Of two at once, the first one gets it. */
  abstract take(context: RestaurantContext, request: StaffRequest): Promise<TakeOutcome>;

  /**
   * Back to the bot, by anyone of the panel. Its counters start again, or it would escalate at once
   * for the same reason. It leaves a turn pending, in case the customer is waiting for an answer:
   * the turn finds out, and says nothing if there is none to give. Who did it goes to the logs,
   * because the conversation has no history.
   */
  abstract release(context: RestaurantContext, request: StaffRequest): Promise<ReleaseOutcome>;
}
