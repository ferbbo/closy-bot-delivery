import { randomUUID } from 'node:crypto';

import type { Outbox } from '../../../src/modules/outbox/outbox.js';
import type { AccessTokenVault } from '../../../src/platform/whatsapp/access-token-vault.js';
import { createConversation, createRestaurant } from '../support/fixtures.js';
import type { TestDatabase } from '../support/test-database.js';

export interface StoredMessage {
  restaurantId: string;
  text: string;
  status: string;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  whatsappMessageId: string | null;
}

/** What is really stored, of any restaurant. */
export async function storedMessage(db: TestDatabase, id: string): Promise<StoredMessage> {
  const { rows } = await db.owner.query<StoredMessage>(
    `SELECT restaurant_id AS "restaurantId", text, status, attempts,
       next_attempt_at AS "nextAttemptAt", last_error AS "lastError",
       whatsapp_message_id AS "whatsappMessageId"
     FROM outbox_messages WHERE id = $1`,
    [id],
  );
  const [row] = rows;
  if (!row) {
    throw new Error('Ese mensaje no está en el outbox');
  }
  return row;
}

/** A restaurant that can send: its number has a sealed token. */
export async function createSendingRestaurant(db: TestDatabase, vault: AccessTokenVault) {
  const restaurant = await createRestaurant(db.owner);
  const accessToken = `fake-token-${restaurant.restaurantId}`;
  await db.owner.query('UPDATE restaurants SET whatsapp_token_encrypted = $2 WHERE id = $1', [
    restaurant.restaurantId,
    vault.seal(restaurant.restaurantId, accessToken),
  ]);
  return { ...restaurant, accessToken };
}

let nextPhone = 573_000_000_100;

/** Each one with a customer of its own. */
export async function createChat(db: TestDatabase, restaurantId: string) {
  const phone = (nextPhone++).toString();
  const { conversationId } = await db.database.withRestaurant(restaurantId, (context) =>
    createConversation(context, phone),
  );
  return { restaurantId, conversationId, phone };
}

/** The answer of a new turn. Returns the id of the message in the queue. */
export async function enqueueText(
  db: TestDatabase,
  outbox: Outbox,
  chat: { restaurantId: string; conversationId: string },
  text: string,
): Promise<string> {
  const { outboxMessageId } = await db.database.withRestaurant(chat.restaurantId, (context) =>
    outbox.enqueue(context, {
      conversationId: chat.conversationId,
      text,
      origin: { kind: 'turn', turnId: randomUUID(), tokens: 0 },
    }),
  );
  return outboxMessageId;
}
