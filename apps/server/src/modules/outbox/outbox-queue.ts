import { Injectable } from '@nestjs/common';

import { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import { Clock } from '../../platform/clock/clock.js';
import { OUTBOX_SEND_LEASE_MS } from '../../platform/config/limits.js';
import { Database } from '../../platform/database/database.js';

/** A message that this process has to send, with everything it needs. */
export interface ClaimedMessage {
  restaurantId: string;
  outboxMessageId: string;
  conversationId: string;
  /** 1 the first time. */
  attempt: number;
  text: string;
  /** Phone of the customer. */
  to: string;
  phoneNumberId: string;
  sealedAccessToken: string | null;
}

/** The queue as the sender sees it. Each operation is a short transaction of its own. */
@Injectable()
export class OutboxQueue {
  constructor(
    private readonly database: Database,
    private readonly alerts: PanelAlerts,
    private readonly clock: Clock,
  ) {}

  /**
   * Takes the next message, in order within its conversation. Moving its next attempt is the lease:
   * if this process dies, another one takes the message when it expires. While it lasts, the message
   * has no last error: that is how `PostgresOutbox` knows that it is on its way.
   */
  claim(): Promise<ClaimedMessage | undefined> {
    const now = this.clock.now();
    return this.database.claimOutboxMessage(now, async ({ tx, restaurantId }, outboxMessageId) => {
      const { conversationId, attempts, text, conversation } = await tx.outboxMessage.update({
        where: { id: outboxMessageId },
        data: {
          attempts: { increment: 1 },
          nextAttemptAt: new Date(now.getTime() + OUTBOX_SEND_LEASE_MS),
          lastError: null,
          updatedAt: now,
        },
        select: {
          conversationId: true,
          attempts: true,
          text: true,
          conversation: { select: { customer: { select: { phone: true } } } },
        },
      });
      const restaurant = await tx.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { whatsappPhoneNumberId: true, whatsappTokenEncrypted: true },
      });
      return {
        restaurantId,
        outboxMessageId,
        conversationId,
        attempt: attempts,
        text,
        to: conversation.customer.phone,
        phoneNumberId: restaurant.whatsappPhoneNumberId,
        sealedAccessToken: restaurant.whatsappTokenEncrypted,
      };
    });
  }

  /**
   * It counts even if the lease expired: the customer has the message, so nobody should send it
   * again. False if another sender had already closed it.
   */
  markSent(message: ClaimedMessage, whatsappMessageId: string): Promise<boolean> {
    return this.database.withRestaurant(message.restaurantId, async ({ tx, restaurantId }) => {
      const { count } = await tx.outboxMessage.updateMany({
        where: { restaurantId, id: message.outboxMessageId, status: 'pending' },
        data: {
          status: 'sent',
          whatsappMessageId,
          lastError: null,
          updatedAt: this.clock.now(),
        },
      });
      return count === 1;
    });
  }

  /** False if the lease expired and another sender has the message. */
  retryLater(message: ClaimedMessage, reason: string, delayMs: number): Promise<boolean> {
    return this.database.withRestaurant(message.restaurantId, async ({ tx, restaurantId }) => {
      const now = this.clock.now();
      const { count } = await tx.outboxMessage.updateMany({
        where: { restaurantId, ...heldBy(message) },
        data: {
          nextAttemptAt: new Date(now.getTime() + delayMs),
          lastError: reason,
          updatedAt: now,
        },
      });
      return count === 1;
    });
  }

  /** For good, with its alert to the panel. False as in `retryLater`. */
  fail(message: ClaimedMessage, reason: string): Promise<boolean> {
    return this.database.withRestaurant(message.restaurantId, async (context) => {
      const { count } = await context.tx.outboxMessage.updateMany({
        where: { restaurantId: context.restaurantId, ...heldBy(message) },
        data: { status: 'failed', lastError: reason, updatedAt: this.clock.now() },
      });
      if (count === 0) {
        return false;
      }
      await this.alerts.publish(context, {
        kind: 'outbox_message_failed',
        outboxMessageId: message.outboxMessageId,
        conversationId: message.conversationId,
      });
      return true;
    });
  }
}

/** Each claim adds an attempt, so the number tells whose the message is. */
function heldBy({ outboxMessageId, attempt }: ClaimedMessage) {
  return { id: outboxMessageId, status: 'pending', attempts: attempt } as const;
}
