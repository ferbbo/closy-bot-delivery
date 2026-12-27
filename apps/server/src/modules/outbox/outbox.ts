import { z } from 'zod';

import { MESSAGE_TEXT_LIMIT } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { OrderStatus } from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';

/** Meta refuses a text without content or longer than this. */
export const messageTextSchema = z.string().max(MESSAGE_TEXT_LIMIT).regex(/\S/);

/** The answer of a turn, with the tokens it used. A turn has only one: a second is not written. */
export interface TurnOrigin {
  kind: 'turn';
  turnId: string;
  tokens: number;
}

/**
 * Why the message exists. It decides its author in the thread and its idempotency key, so that
 * nobody has to invent a key and two modules never use the same one.
 */
export type MessageOrigin =
  | TurnOrigin
  /** The order entered a status that the customer must know about. */
  | { kind: 'order_notice'; orderId: string; status: OrderStatus }
  /** Written in the panel. The tablet makes a new `clickId` for each click, not for each retry. */
  | { kind: 'staff'; staffUserId: string; clickId: string };

export interface NewMessage {
  conversationId: string;
  text: string;
  origin: MessageOrigin;
}

export interface EnqueuedMessage {
  outboxMessageId: string;
  /** Its entry in the thread. */
  messageId: string;
  /** False when that origin already had its message: this one was not written. */
  created: boolean;
}

/** What Meta reports about a message that it already accepted. */
export type DeliveryStatusUpdate =
  | { whatsappMessageId: string; status: 'sent' | 'delivered' | 'read' }
  /** The code is the one of Meta, never its text. Null if it did not give one. */
  | { whatsappMessageId: string; status: 'failed'; errorCode: string | null };

export type DeliveryStatusOutcome =
  | 'recorded'
  /** Repeated or late: the message already was in that status or in a newer one. */
  | 'ignored'
  /** No message of this restaurant has that id. Meta also reports what others sent. */
  | 'unknown_message';

/** The only way a message reaches the customer. */
export abstract class Outbox {
  /**
   * Writes the message in the thread and in the queue, inside the transaction it receives. The
   * messages of a conversation go out in the order in which they were enqueued.
   */
  abstract enqueue(context: RestaurantContext, message: NewMessage): Promise<EnqueuedMessage>;

  /**
   * Holds the conversation until the transaction ends, as `enqueue` does. Whoever changes a row and
   * may then write to the customer calls it first: with the conversation always locked before the
   * rest, two transactions never wait for each other. It fails if it is not of this restaurant.
   */
  abstract lockConversation(context: RestaurantContext, conversationId: string): Promise<void>;

  /**
   * The status only moves forward: sent, delivered, read. `failed` is final and only follows
   * `sent`; the first time, it alerts the panel.
   */
  abstract recordDeliveryStatus(
    context: RestaurantContext,
    update: DeliveryStatusUpdate,
  ): Promise<DeliveryStatusOutcome>;
}

/** Unique within the restaurant. */
export function idempotencyKeyOf(origin: MessageOrigin): string {
  switch (origin.kind) {
    case 'turn':
      return `turn:${origin.turnId}`;
    case 'order_notice':
      return `order:${origin.orderId}:${origin.status}`;
    case 'staff':
      return `staff:${origin.clickId}`;
  }
}

/** Whoever takes a text from outside validates it before: here it is a mistake in our code. */
export function assertMessageText(text: string): void {
  if (!messageTextSchema.safeParse(text).success) {
    throw new SafeError('El texto del mensaje no se puede enviar: está vacío o es muy largo');
  }
}
