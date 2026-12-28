import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { type PanelAlert, panelAlertSchema } from './panel-alerts.js';

const orderId = randomUUID();
const conversationId = randomUUID();

describe('panelAlertSchema', () => {
  it.each<PanelAlert>([
    { kind: 'kitchen_ticket_seen', orderId },
    { kind: 'order_awaits_approval', orderId },
    { kind: 'order_cancelled_by_customer', orderId },
    { kind: 'payment_receipt_received', orderId },
    { kind: 'order_changed', orderId },
    { kind: 'conversation_escalated', conversationId },
    { kind: 'customer_message_received', conversationId },
    { kind: 'conversation_changed', conversationId },
  ])('lets $kind through', (alert) => {
    expect(panelAlertSchema.parse(alert)).toEqual(alert);
  });

  it('carries identifiers and nothing else', () => {
    expect(
      panelAlertSchema.parse({ kind: 'conversation_escalated', conversationId, text: 'Hola' }),
    ).toEqual({ kind: 'conversation_escalated', conversationId });
  });
});
