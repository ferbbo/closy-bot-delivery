import { z } from 'zod';

import type { RestaurantContext } from '../database/database.js';

/**
 * What the panel must hear about at once. It only points at a row: whoever receives it reads the
 * truth from the database, so losing one never hides anything (D-15). No customer data goes here.
 */
export const panelAlertSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('kitchen_ticket_published'), orderId: z.guid() }),
  z.object({ kind: z.literal('kitchen_ticket_updated'), orderId: z.guid() }),
  /** Somebody saw it as it is now: the other screens stop calling. */
  z.object({ kind: z.literal('kitchen_ticket_seen'), orderId: z.guid() }),
  z.object({
    kind: z.literal('outbox_message_failed'),
    outboxMessageId: z.guid(),
    conversationId: z.guid(),
  }),
  /** It is too large, or it must be paid before cooking. */
  z.object({ kind: z.literal('order_awaits_approval'), orderId: z.guid() }),
  z.object({ kind: z.literal('order_cancelled_by_customer'), orderId: z.guid() }),
  z.object({ kind: z.literal('payment_receipt_received'), orderId: z.guid() }),
  /** Any other change of an order or its payment, so that every open panel shows the same. */
  z.object({ kind: z.literal('order_changed'), orderId: z.guid() }),
  z.object({ kind: z.literal('conversation_escalated'), conversationId: z.guid() }),
  /** Somebody took it or gave it back to the bot. */
  z.object({ kind: z.literal('conversation_changed'), conversationId: z.guid() }),
]);

export type PanelAlert = z.infer<typeof panelAlertSchema>;

/** What travels from one process to the other. */
export const panelAlertSignalSchema = z.object({
  restaurantId: z.guid(),
  alert: panelAlertSchema,
});

export type PanelAlertSignal = z.infer<typeof panelAlertSignalSchema>;

export const PANEL_ALERTS_CHANNEL = 'panel_alerts';

export abstract class PanelAlerts {
  /** It arrives when the transaction of the context commits. If it is undone, it never does. */
  abstract publish(context: RestaurantContext, alert: PanelAlert): Promise<void>;
}
