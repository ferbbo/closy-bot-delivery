import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import { TURN_GROUPING_LIMIT_MS, TURN_GROUPING_MS } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { InboundMessage } from './webhook-payload.js';

export type StoredOutcome =
  | { outcome: 'stored'; conversationId: string }
  /** Meta had already sent it: nothing changed. */
  | { outcome: 'repeated' };

/** The entry queue: the message, and its conversation with a turn pending. */
@Injectable()
export class MessageInbox {
  constructor(private readonly clock: Clock) {}

  /** Everything goes in the transaction it receives. A repeated message changes nothing. */
  async store(context: RestaurantContext, message: InboundMessage): Promise<StoredOutcome> {
    const { tx, restaurantId } = context;
    const customerId = await this.registerCustomer(context, message);
    const conversationId = await this.lockOpenConversation(context, customerId, message);
    if (conversationId === undefined) {
      return { outcome: 'repeated' };
    }
    const now = this.clock.now();
    // The unique id of Meta decides, also between two deliveries at the same time.
    const [stored] = await tx.message.createManyAndReturn({
      data: {
        restaurantId,
        conversationId,
        whatsappMessageId: message.whatsappMessageId,
        author: 'customer',
        ...message.content,
        createdAt: now,
      },
      skipDuplicates: true,
      select: { id: true },
    });
    if (!stored) {
      return { outcome: 'repeated' };
    }
    await this.markPendingTurn(context, conversationId, now);
    return { outcome: 'stored', conversationId };
  }

  private async registerCustomer(
    { tx, restaurantId }: RestaurantContext,
    { phone, customerName }: InboundMessage,
  ): Promise<string> {
    await tx.customer.createMany({
      data: { restaurantId, phone, name: customerName },
      skipDuplicates: true,
    });
    const customer = await tx.customer.findUniqueOrThrow({
      where: { restaurantId_phone: { restaurantId, phone } },
      select: { id: true },
    });
    return customer.id;
  }

  /**
   * Opens the conversation or locks the one already open, so that the messages of a customer enter
   * one at a time. Undefined if the message is already stored: otherwise, one that Meta repeats
   * after the conversation was closed would open another one, with nothing in it.
   */
  private async lockOpenConversation(
    { tx, restaurantId }: RestaurantContext,
    customerId: string,
    { whatsappMessageId, sentAt }: InboundMessage,
  ): Promise<string | undefined> {
    const now = this.clock.now();
    const lastMessageAt = sentAt < now ? sentAt : now;
    const [conversation] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO conversations AS open
        (restaurant_id, customer_id, last_customer_message_at, created_at, updated_at)
      SELECT ${restaurantId}::uuid, ${customerId}::uuid, ${lastMessageAt.toISOString()}::timestamptz,
        ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz
      WHERE NOT EXISTS (SELECT FROM messages WHERE whatsapp_message_id = ${whatsappMessageId})
      ON CONFLICT (restaurant_id, customer_id) WHERE closed_at IS NULL DO UPDATE SET
        last_customer_message_at =
          GREATEST(open.last_customer_message_at, EXCLUDED.last_customer_message_at),
        updated_at = EXCLUDED.updated_at
      RETURNING id`;
    return conversation?.id;
  }

  /**
   * The turn waits a little for more messages, but not forever. It never moves back: a turn that
   * failed keeps its wait before the next attempt. With a person in charge there is no turn, and
   * the message stays in the thread for whoever attends it.
   */
  private async markPendingTurn(
    { tx }: RestaurantContext,
    conversationId: string,
    now: Date,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE conversations SET
        turn_pending_since = COALESCE(turn_pending_since, moment.now),
        turn_ready_at = GREATEST(turn_ready_at, LEAST(
          moment.now + ${TURN_GROUPING_MS}::int * interval '1 millisecond',
          COALESCE(turn_pending_since, moment.now)
            + ${TURN_GROUPING_LIMIT_MS}::int * interval '1 millisecond'))
      FROM (SELECT ${now.toISOString()}::timestamptz AS now) AS moment
      WHERE id = ${conversationId}::uuid AND mode = 'bot'`;
  }
}
