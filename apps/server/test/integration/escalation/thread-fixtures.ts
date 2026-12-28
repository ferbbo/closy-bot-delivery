import { randomUUID } from 'node:crypto';

import type { FakeThreadMessage } from '../../../src/modules/escalation/fake-conversations.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';

/** A message as the webhook, the turn and the outbox leave it. Returns its id. */
export async function storeMessage(
  { tx, restaurantId }: RestaurantContext,
  conversationId: string,
  message: FakeThreadMessage,
  at = new Date(),
): Promise<string> {
  const id = randomUUID();
  const { author, kind = 'text', text = null, staffUserId = null, hasFile = false } = message;
  await tx.message.create({
    data: {
      id,
      restaurantId,
      conversationId,
      author,
      kind,
      text,
      staffUserId,
      whatsappMessageId: `wamid.${id}`,
      mediaKey: hasFile ? `restaurantes/${restaurantId}/${id}.jpg` : null,
      createdAt: at,
    },
  });
  if (author === 'customer') {
    await tx.conversation.update({
      where: { id: conversationId, restaurantId },
      data: { lastCustomerMessageAt: at },
    });
    return id;
  }
  const status = message.delivery ?? 'sent';
  await tx.outboxMessage.create({
    data: {
      restaurantId,
      conversationId,
      messageId: id,
      text: text ?? '',
      status,
      idempotencyKey: `test:${id}`,
      createdAt: at,
      ...(status !== 'pending' && { whatsappMessageId: `wamid.out.${id}` }),
    },
  });
  return id;
}
