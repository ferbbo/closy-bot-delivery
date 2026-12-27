import { randomUUID } from 'node:crypto';

import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import type { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { OutboxStatus } from '../../platform/database/generated/enums.js';
import {
  assertMessageText,
  type DeliveryStatusOutcome,
  type DeliveryStatusUpdate,
  type EnqueuedMessage,
  idempotencyKeyOf,
  type NewMessage,
  Outbox,
} from './outbox.js';

export interface FakeOutboxMessage extends NewMessage {
  restaurantId: string;
  outboxMessageId: string;
  messageId: string;
  status: OutboxStatus;
  whatsappMessageId: string | null;
}

/** What each status may follow. */
const PREVIOUS: Record<DeliveryStatusUpdate['status'], OutboxStatus[]> = {
  sent: [],
  delivered: ['sent'],
  read: ['sent', 'delivered'],
  failed: ['sent'],
};

/** In memory: it keeps the messages even if the transaction that enqueued them is undone. */
export class FakeOutbox extends Outbox {
  /** In the order in which they were enqueued. */
  readonly messages: FakeOutboxMessage[] = [];

  constructor(private readonly alerts: PanelAlerts = new FakePanelAlerts()) {
    super();
  }

  // Async, so that a refused text rejects the promise as the real one does.
  // eslint-disable-next-line @typescript-eslint/require-await
  async enqueue(
    { restaurantId }: RestaurantContext,
    message: NewMessage,
  ): Promise<EnqueuedMessage> {
    assertMessageText(message.text);
    const key = idempotencyKeyOf(message.origin);
    const existing = this.messages.find(
      (other) => other.restaurantId === restaurantId && idempotencyKeyOf(other.origin) === key,
    );
    if (existing) {
      const { outboxMessageId, messageId } = existing;
      return { outboxMessageId, messageId, created: false };
    }
    const ids = { outboxMessageId: randomUUID(), messageId: randomUUID() };
    this.messages.push({
      ...message,
      ...ids,
      restaurantId,
      status: 'pending',
      whatsappMessageId: null,
    });
    return { ...ids, created: true };
  }

  /** In memory there is nothing to wait for. */
  lockConversation(): Promise<void> {
    return Promise.resolve();
  }

  async recordDeliveryStatus(
    context: RestaurantContext,
    update: DeliveryStatusUpdate,
  ): Promise<DeliveryStatusOutcome> {
    const message = this.messages.find(
      (other) =>
        other.restaurantId === context.restaurantId &&
        other.whatsappMessageId === update.whatsappMessageId,
    );
    if (!message) {
      return 'unknown_message';
    }
    if (!PREVIOUS[update.status].includes(message.status)) {
      return 'ignored';
    }
    message.status = update.status;
    if (update.status === 'failed') {
      const { outboxMessageId, conversationId } = message;
      await this.alerts.publish(context, {
        kind: 'outbox_message_failed',
        outboxMessageId,
        conversationId,
      });
    }
    return 'recorded';
  }

  /** As the sender does when Meta accepts the message. Returns the id that Meta gives it. */
  markSent(outboxMessageId: string): string {
    const message = this.find(outboxMessageId);
    message.status = 'sent';
    message.whatsappMessageId = `wamid.FAKE_${randomUUID()}`;
    return message.whatsappMessageId;
  }

  find(outboxMessageId: string): FakeOutboxMessage {
    const message = this.messages.find((other) => other.outboxMessageId === outboxMessageId);
    if (!message) {
      throw new Error('El outbox falso no tiene ese mensaje');
    }
    return message;
  }
}
