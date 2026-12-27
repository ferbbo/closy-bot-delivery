import { Injectable } from '@nestjs/common';

import { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { OutboxStatus } from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import {
  assertMessageText,
  type DeliveryStatusOutcome,
  type DeliveryStatusUpdate,
  type EnqueuedMessage,
  idempotencyKeyOf,
  type MessageOrigin,
  type NewMessage,
  Outbox,
} from './outbox.js';

/** What each status may follow. */
const PREVIOUS: Record<DeliveryStatusUpdate['status'], OutboxStatus[]> = {
  sent: [],
  delivered: ['sent'],
  read: ['sent', 'delivered'],
  failed: ['sent'],
};

@Injectable()
export class PostgresOutbox extends Outbox {
  constructor(
    private readonly alerts: PanelAlerts,
    private readonly clock: Clock,
  ) {
    super();
  }

  async enqueue(context: RestaurantContext, message: NewMessage): Promise<EnqueuedMessage> {
    const { tx, restaurantId } = context;
    const { conversationId, text, origin } = message;
    assertMessageText(text);
    await this.lockConversation(context, conversationId);

    const idempotencyKey = idempotencyKeyOf(origin);
    const now = this.clock.now();
    // The unique key decides, without an error that would undo what the transaction already did.
    const [queued] = await tx.outboxMessage.createManyAndReturn({
      data: {
        restaurantId,
        conversationId,
        text,
        idempotencyKey,
        nextAttemptAt: now,
        createdAt: now,
        updatedAt: now,
      },
      skipDuplicates: true,
      select: { id: true },
    });
    if (!queued) {
      return this.findEnqueued(context, idempotencyKey);
    }
    const { id: messageId } = await tx.message.create({
      data: {
        restaurantId,
        conversationId,
        kind: 'text',
        text,
        createdAt: now,
        ...authorOf(origin),
      },
      select: { id: true },
    });
    await tx.outboxMessage.update({
      where: { id: queued.id },
      data: { messageId, updatedAt: now },
      select: { id: true },
    });
    return { outboxMessageId: queued.id, messageId, created: true };
  }

  async recordDeliveryStatus(
    context: RestaurantContext,
    update: DeliveryStatusUpdate,
  ): Promise<DeliveryStatusOutcome> {
    const { tx, restaurantId } = context;
    const { whatsappMessageId } = update;
    // The sender may mark the message between any two of these queries, and each one sees what is
    // committed by then. In this order, what the first two miss is found by the change.
    const isSending = await this.isSending(context);
    const known = await tx.outboxMessage.findFirst({
      where: { restaurantId, whatsappMessageId },
      select: { id: true },
    });
    const [changed] = await tx.outboxMessage.updateManyAndReturn({
      where: { restaurantId, whatsappMessageId, status: { in: PREVIOUS[update.status] } },
      data: {
        status: update.status,
        updatedAt: this.clock.now(),
        ...(update.status === 'failed' && { lastError: update.errorCode ?? 'unknown' }),
      },
      select: { id: true, conversationId: true },
    });
    if (changed) {
      if (update.status === 'failed') {
        await this.alerts.publish(context, {
          kind: 'outbox_message_failed',
          outboxMessageId: changed.id,
          conversationId: changed.conversationId,
        });
      }
      return 'recorded';
    }
    if (known) {
      return 'ignored';
    }
    if (isSending) {
      // It may be of that one, whose id is not written yet. Ignoring it could hide a failure.
      throw new SafeError(
        'Llegó un estado de entrega mientras se enviaba un mensaje: Meta lo repetirá',
      );
    }
    return 'unknown_message';
  }

  /**
   * Two writers of a conversation go one after the other, so the order of the queue is the one of
   * their transactions. This lock does not collide with the one that a new row of the thread puts
   * on its conversation: a stronger one would leave two such transactions waiting for each other.
   */
  private async lockConversation(
    { tx, restaurantId }: RestaurantContext,
    conversationId: string,
  ): Promise<void> {
    const locked = await tx.$queryRaw<unknown[]>`
      SELECT id FROM conversations
      WHERE restaurant_id = ${restaurantId}::uuid AND id = ${conversationId}::uuid
      FOR NO KEY UPDATE`;
    if (locked.length === 0) {
      throw new SafeError('La conversación no es de este restaurante');
    }
  }

  private async findEnqueued(
    { tx, restaurantId }: RestaurantContext,
    idempotencyKey: string,
  ): Promise<EnqueuedMessage> {
    const { id, messageId } = await tx.outboxMessage.findUniqueOrThrow({
      where: { restaurantId_idempotencyKey: { restaurantId, idempotencyKey } },
      select: { id: true, messageId: true },
    });
    if (messageId === null) {
      throw new SafeError('Un mensaje del outbox no tiene su entrada en el hilo');
    }
    return { outboxMessageId: id, messageId, created: false };
  }

  /** `OutboxQueue.claim` leaves a message like this while it is sent. */
  private async isSending({ tx, restaurantId }: RestaurantContext): Promise<boolean> {
    const sending = await tx.outboxMessage.findFirst({
      where: {
        restaurantId,
        status: 'pending',
        attempts: { gt: 0 },
        lastError: null,
        nextAttemptAt: { gt: this.clock.now() },
      },
      select: { id: true },
    });
    return sending !== null;
  }
}

function authorOf(origin: MessageOrigin) {
  switch (origin.kind) {
    case 'turn':
      return { author: 'bot', turnId: origin.turnId, tokens: origin.tokens } as const;
    case 'order_notice':
      return { author: 'bot' } as const;
    case 'staff':
      return { author: 'staff', staffUserId: origin.staffUserId } as const;
  }
}
