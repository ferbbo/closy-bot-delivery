import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { DATA_NOTICE } from '../../src/modules/orchestrator/turn-texts.js';
import { TURN_LEASE_MS } from '../../src/platform/config/limits.js';
import { Customer } from '../conversations/support/customer.js';
import { together, use, write } from '../conversations/support/scripted-model.js';
import { type Place, Stage } from '../conversations/support/stage.js';
import { inboundMessage } from '../support/meta/webhooks.js';

/** From the webhook of Meta to what Meta is asked to send, through both processes and Postgres. */
describe('the whole path', () => {
  let stage: Stage;
  let place: Place;
  let customer: Customer;

  beforeAll(async () => {
    stage = await Stage.open();
  });

  beforeEach(async () => {
    place = await stage.openRestaurant();
    customer = new Customer(stage, place);
  });

  afterAll(async () => {
    await stage.close();
  });

  const count = async (table: string) => {
    const { rows } = await stage.db.owner.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${table} WHERE restaurant_id = $1`,
      [place.restaurantId],
    );
    return rows[0]?.count;
  };

  it('F-18 a conversation leaves an order, its ticket and one message for each turn', async () => {
    const first = await customer.prepares(
      'Hola, ¿tienen papas?',
      use('buscar_producto', { query: 'papas' }),
      write('Sí, a $8.000. ¿Te provocan?'),
    );
    expect(first).toBe(`${DATA_NOTICE}\n\nSí, a $8.000. ¿Te provocan?`);
    await customer.readsSummary(2);
    const last = await customer.prepares('Sí, confirmo', use('confirmar_pedido'));

    const order = await customer.onlyOrder();
    expect(order).toMatchObject({
      status: 'confirmed',
      payment: 'pending',
      total: 21_000,
      address: 'Calle 1 # 2-3, La Candelaria',
      items: [{ name: 'Papas a la francesa', quantity: 2, notes: '' }],
      tickets: 1,
    });
    expect(last).toBe(`Tu pedido ${order.code} quedó confirmado. Total: $21.000.`);
    expect(customer.received).toHaveLength(3);
    expect(await count('outbox_messages')).toBe(3);

    const thread = await customer.chat.messages();
    expect(thread.map(({ author }) => author)).toEqual([
      'customer',
      'bot',
      'customer',
      'bot',
      'customer',
      'bot',
    ]);
    // Each answer carries the turn of what it answers, and what it cost.
    for (const index of [0, 2, 4]) {
      expect(thread[index]?.turnId).not.toBeNull();
      expect(thread[index + 1]?.turnId).toBe(thread[index]?.turnId);
      expect(thread[index + 1]?.tokens).toBeGreaterThan(0);
    }
    const { rows } = await stage.db.owner.query(
      "SELECT DISTINCT status FROM outbox_messages WHERE restaurant_id = $1 AND status <> 'sent'",
      [place.restaurantId],
    );
    expect(rows).toEqual([]);
  });

  it.each(['one after the other', 'in parallel'])(
    'T-01: the same webhook twice, %s, is one message, one order and one answer',
    async (how) => {
      await customer.readsSummary();
      const received = customer.received.length;
      const messages = await count('messages');
      stage.model.play([use('confirmar_pedido')], { preparing: true });
      const webhook = inboundMessage({
        from: customer.phone,
        at: stage.clock.now(),
        phoneNumberId: place.phoneNumberId,
        content: { type: 'text', text: { body: 'Sí, confirmo' } },
      });

      const statuses =
        how === 'in parallel'
          ? await Promise.all([stage.receive(webhook), stage.receive(webhook)])
          : [await stage.receive(webhook), await stage.receive(webhook)];
      stage.clock.advance(3_000);
      await Promise.all([stage.work(), stage.work()]);
      // Meta insists once more when everything is over.
      statuses.push(await stage.receive(webhook));
      stage.clock.advance(10_000);
      await stage.work();

      stage.model.assertPlayed();
      expect(statuses).toEqual([200, 200, 200]);
      expect(await count('messages')).toBe((messages ?? 0) + 2);
      expect(customer.received).toHaveLength(received + 1);
      expect(await customer.onlyOrder()).toMatchObject({ status: 'confirmed', tickets: 1 });
    },
  );

  it('T-05: a worker that dies while the model answers leaves one order and one answer', async () => {
    await customer.readsSummary();
    const received = customer.received.length;
    stage.model.play([use('confirmar_pedido'), use('confirmar_pedido')], { preparing: true });
    await customer.send('Sí, confirmo');
    stage.clock.advance(3_000);
    const reply = stage.model.reply.bind(stage.model);
    let isFirst = true;
    stage.model.reply = async (request) => {
      const answer = await reply(request);
      if (isFirst) {
        isFirst = false;
        stage.clock.advance(TURN_LEASE_MS + 1);
        expect(await stage.releaseExpired()).toBe(true);
        await stage.work();
      }
      return answer;
    };
    try {
      await stage.work();
    } finally {
      stage.model.reply = reply;
    }

    stage.model.assertPlayed();
    expect(customer.received).toHaveLength(received + 1);
    expect(await customer.onlyOrder()).toMatchObject({ status: 'confirmed', tickets: 1 });
  });

  it.each([
    ['they asked for it', true],
    ['somebody of the panel took it', false],
  ])(
    'T-26: with a person in charge the bot is quiet, and goes on with the cart: %s',
    async (_name, isAsked) => {
      await customer.prepares(
        'Unas papas para la Calle 1 # 2-3 en La Candelaria',
        together(
          customer.adds('fries'),
          use('fijar_entrega', { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' }),
        ),
        write('Listo. ¿Cómo vas a pagar?'),
      );
      const panel = stage.panel(place);
      const { id: conversationId } = await customer.chat.conversation();
      if (isAsked) {
        await customer.prepares(
          'Quiero hablar con alguien',
          use('pedir_humano', { reason: 'customer_request' }),
        );
      }
      expect(await panel.take(conversationId)).toEqual({ outcome: 'taken' });
      const cart = await customer.cart();

      expect(await customer.prepares('¿Puedo pagar con tarjeta?')).toBeNull();
      await panel.write(conversationId, 'Solo recibimos efectivo, Nequi o transferencia');
      await stage.work();
      expect(customer.received.at(-1)).toBe('Solo recibimos efectivo, Nequi o transferencia');
      expect(customer.requests).toEqual([]);

      // The person already answered: giving it back says nothing.
      expect(await panel.release(conversationId)).toEqual({ outcome: 'released' });
      const received = customer.received.length;
      await stage.work();
      expect(customer.received).toHaveLength(received);
      expect(await customer.cart()).toEqual(cart);

      const answer = await customer.prepares(
        'Entonces en efectivo',
        use('fijar_pago', { paymentMethod: 'cash' }),
        use('resumen_pedido'),
        write('¿Lo confirmas?'),
      );
      expect(answer).toContain('*Total: $13.000*');
      // The model reads what the person said, as part of the same chat.
      expect(customer.requests[0]?.messages).toContainEqual({
        role: 'assistant',
        text: 'Solo recibimos efectivo, Nequi o transferencia',
        toolCalls: [],
      });
      await customer.prepares('Sí, confirmo', use('confirmar_pedido'));
      expect(await customer.onlyOrder()).toMatchObject({ total: 13_000, tickets: 1 });
    },
  );

  it('T-26: what nobody answered is answered when it comes back', async () => {
    await customer.prepares(
      'Una persona, por favor',
      use('pedir_humano', { reason: 'customer_request' }),
    );
    expect(await customer.prepares('¿Tienen papas?')).toBeNull();
    const { id: conversationId } = await customer.chat.conversation();

    await stage.panel(place).release(conversationId);
    stage.model.play([use('buscar_producto', { query: 'papas' }), write('Sí, a $8.000')], {
      preparing: true,
    });
    await stage.work();

    stage.model.assertPlayed();
    expect(customer.received.at(-1)).toContain('Sí, a $8.000');
  });

  it('T-32: the logs of a conversation do not say what was said, nor to whom', async () => {
    const order = await customer.placesOrder();

    const logs = JSON.stringify(stage.records);

    expect(logs).toContain(order.id);
    for (const secret of ['Calle 1', 'Candelaria', 'Papas', customer.phone, 'confirmo']) {
      expect(logs).not.toContain(secret);
    }
  });
});
