import { z } from 'zod';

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
