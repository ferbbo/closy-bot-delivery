import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import type { RestaurantContext } from '../../../src/platform/database/database.js';

export const PHONE = '573000000001';

/** As the owner: the application cannot create restaurants or staff accounts. */
export async function createRestaurant(
  owner: pg.Client,
  { maxConcurrentTurns = 8 }: { maxConcurrentTurns?: number } = {},
): Promise<{ restaurantId: string; phoneNumberId: string; staffUserId: string; username: string }> {
  const restaurantId = randomUUID();
  const staffUserId = randomUUID();
  const phoneNumberId = `phone-${restaurantId}`;
  const username = `staff-${restaurantId}`;
  await owner.query(
    `INSERT INTO restaurants (id, name, whatsapp_number, whatsapp_phone_number_id, max_concurrent_turns)
     VALUES ($1, 'Restaurante de prueba', '573000000000', $2, $3)`,
    [restaurantId, phoneNumberId, maxConcurrentTurns],
  );
  await owner.query(
    `INSERT INTO staff_users (id, restaurant_id, name, username, password_hash)
     VALUES ($1, $2, 'Encargado de prueba', $3, '!')`,
    [staffUserId, restaurantId, username],
  );
  return { restaurantId, phoneNumberId, staffUserId, username };
}

export async function createConversation(
  { tx, restaurantId }: RestaurantContext,
  phone = PHONE,
): Promise<{ customerId: string; conversationId: string }> {
  const customer = await tx.customer.create({ data: { restaurantId, phone } });
  const conversation = await tx.conversation.create({
    data: { restaurantId, customerId: customer.id },
  });
  return { customerId: customer.id, conversationId: conversation.id };
}

/** One row in every table that hangs from an order, with everything an order needs. */
export async function createOrder(context: RestaurantContext) {
  const { tx, restaurantId } = context;
  const { customerId, conversationId } = await createConversation(context);
  const product = await tx.product.create({
    data: { restaurantId, name: 'Hamburguesa', price: 20_000, category: 'Hamburguesas' },
  });
  const group = await tx.modifierGroup.create({
    data: { restaurantId, productId: product.id, name: 'Adiciones' },
  });
  const modifier = await tx.modifier.create({
    data: { restaurantId, modifierGroupId: group.id, name: 'Queso', additionalPrice: 3_000 },
  });
  const zone = await tx.deliveryZone.create({ data: { restaurantId, name: 'Centro', fee: 5_000 } });
  const cart = await tx.cart.create({ data: { restaurantId, conversationId } });
  const message = await tx.message.create({
    data: {
      restaurantId,
      conversationId,
      author: 'customer',
      kind: 'text',
      text: 'Hola',
      whatsappMessageId: `wamid.${randomUUID()}`,
    },
  });
  const outboxMessage = await tx.outboxMessage.create({
    data: { restaurantId, conversationId, text: 'Hola', idempotencyKey: randomUUID() },
  });
  const order = await tx.order.create({
    data: {
      restaurantId,
      customerId,
      conversationId,
      cartId: cart.id,
      deliveryZoneId: zone.id,
      code: 'A1',
      status: 'confirmed',
      paymentMethod: 'cash',
      address: 'Calle 1 # 2-3',
      deliveryFee: 5_000,
      subtotal: 20_000,
      total: 25_000,
      takenBy: 'bot',
    },
  });
  const item = await tx.orderItem.create({
    data: {
      restaurantId,
      orderId: order.id,
      productId: product.id,
      position: 0,
      name: product.name,
      unitPrice: product.price,
      quantity: 1,
    },
  });
  const event = await tx.orderEvent.create({
    data: {
      restaurantId,
      orderId: order.id,
      kind: 'transition',
      toStatus: 'confirmed',
      actor: 'system',
    },
  });
  const ticket = await tx.kitchenTicket.create({
    data: { restaurantId, orderId: order.id, destination: 'panel' },
  });
  return {
    customerId,
    conversationId,
    productId: product.id,
    groupId: group.id,
    modifierId: modifier.id,
    zoneId: zone.id,
    cartId: cart.id,
    messageId: message.id,
    outboxMessageId: outboxMessage.id,
    orderId: order.id,
    itemId: item.id,
    eventId: event.id,
    ticketId: ticket.id,
  };
}
