import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import {
  UNREADABLE,
  VOICE_NOTE_NOT_UNDERSTOOD,
  VOICE_NOTE_TOO_LONG,
} from '../../src/modules/orchestrator/turn-texts.js';
import { FakeDecider } from '../../src/platform/ai/fake-ai.js';
import { fakeVoiceNote } from '../../src/platform/whatsapp/fake-voice-note.js';
import { Customer } from './support/customer.js';
import { type Seen, together, use, write } from './support/scripted-model.js';
import { type Place, Stage } from './support/stage.js';

/** The menu, the order and the table of edge cases of docs/agente-conversacional.md. */
describe('ordering', () => {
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

  const setProduct = (productId: string, change: string) =>
    stage.db.owner.query(`UPDATE products SET ${change} WHERE id = $1`, [productId]);

  /** The only dish of the cart, as the last tool that showed it left it. */
  const itemOf = ({ results }: Seen): string => {
    const shown = results.flatMap(({ cart }) => (cart === undefined ? [] : [cart])).at(-1);
    return (shown as { items: { itemId: string }[] }).items[0]?.itemId ?? '';
  };
  /** The same, when the turn began with it. */
  const itemAtStart = ({ request }: Seen): string =>
    /"itemId":"([^"]+)"/.exec(JSON.stringify(request.messages).replaceAll('\\"', '"'))?.[1] ?? '';

  describe('F-01 what the restaurant has', () => {
    it('tells the menu, the hours and the coverage from the database', async () => {
      const menu = await customer.says(
        '¿Qué hay de comer y cuánto vale?',
        use('ver_menu', { category: null }),
        write('Tenemos hamburguesa clásica a $22.000 y papas a $8.000. ¿Qué te provoca?'),
      );
      expect(menu).toMatch(/22\.000/);
      expect(menu).toMatch(/8\.000/);

      const business = await customer.says(
        '¿Llevan a La Candelaria? ¿Cuánto vale el domicilio?',
        use('consultar_negocio'),
        write('Sí, a La Candelaria el domicilio vale $5.000.'),
      );
      expect(business).toMatch(/5\.000/);
    });

    it('T-12: a price that changed is not repeated from the chat', async () => {
      await customer.prepares(
        '¿Cuánto valen las papas?',
        use('buscar_producto', { query: 'papas' }),
        write('Las papas valen $8.000'),
      );
      await setProduct(place.id.fries, 'price = 9500');

      const answer = await customer.says(
        '¿Cuánto era que valían las papas?',
        write('Valen $8.000'),
        use('buscar_producto', { query: 'papas' }),
        write('Ahora valen $9.500'),
      );

      expect(answer).toContain('9.500');
      expect(answer).not.toContain('8.000');
    });

    it('T-13: a dish that sold out is not added from the next answer on', async () => {
      await customer.prepares(
        '¿Qué hay?',
        use('ver_menu', { category: null }),
        write('Tenemos hamburguesa y papas'),
      );
      await setProduct(place.id.fries, 'available = false');

      await customer.says(
        'Dame unas papas',
        customer.adds('fries'),
        write('Las papas se agotaron. ¿Te provoca una hamburguesa?'),
      );

      expect(await customer.cart()).toEqual([]);
    });
  });

  describe('F-02 to F-04 an order', () => {
    it('goes from the menu to the kitchen, by text and by voice, with one message per turn', async () => {
      stage.transcriber.transcriptions.answerNext({
        text: 'Quiero dos hamburguesas clásicas en término medio, con tocineta',
      });
      await customer.says(
        { type: 'audio', audio: { id: 'media-1' } },
        use('buscar_producto', { query: 'hamburguesa' }),
        customer.adds('burger', { quantity: 2, modifierIds: [place.id.medium, place.id.bacon] }),
        write('Listo, dos hamburguesas con tocineta. ¿A qué dirección?'),
      );
      expect(await customer.cart()).toMatchObject([{ productId: place.id.burger, quantity: 2 }]);
      const summary = await customer.says(
        'A la Calle 45 # 12-30, en Marly. Pago por Nequi',
        together(
          use('fijar_entrega', { address: 'Calle 45 # 12-30', neighborhood: 'Marly' }),
          use('fijar_pago', { paymentMethod: 'nequi' }),
          use('resumen_pedido'),
        ),
        write('¿Lo confirmas?'),
      );
      // (22.000 + 4.000) × 2 + 8.000
      expect(summary).toContain('*Total: $60.000*');

      const confirmed = await customer.says('Sí, confirmo', use('confirmar_pedido'));

      const order = await customer.onlyOrder();
      expect(order).toMatchObject({ status: 'confirmed', total: 60_000, tickets: 1 });
      expect(confirmed).toContain(`Tu pedido ${order.code} quedó confirmado. Total: $60.000`);
      expect(await customer.cart()).toEqual([]);
    });

    it('T-15: a condition is not a yes, and the change asks for another summary', async () => {
      await customer.readsSummary();

      const answer = await customer.says(
        'Sí, pero sin sal',
        use('confirmar_pedido'),
        use('modificar_carrito', (seen: Seen) => ({
          change: { action: 'update', itemId: itemAtStart(seen), notes: 'sin sal' },
        })),
        use('resumen_pedido'),
        write('Van sin sal. ¿Lo confirmas?'),
      );
      expect(await customer.allOrders()).toEqual([]);
      expect(answer).toContain('sin sal');
      expect(answer).toContain('*Total: $13.000*');

      await customer.says('Sí', use('confirmar_pedido'));

      expect(await customer.onlyOrder()).toMatchObject({ items: [{ notes: 'sin sal' }] });
    });

    it('T-17: with another price since the summary, the yes is not enough', async () => {
      await customer.readsSummary();
      await setProduct(place.id.fries, 'price = 9500');

      const answer = await customer.says(
        'Sí, confirmo',
        use('confirmar_pedido'),
        use('resumen_pedido'),
        write('Cambió el precio. ¿Lo confirmas así?'),
      );

      expect(await customer.allOrders()).toEqual([]);
      expect(answer).toContain('*Total: $14.500*');
    });

    it('T-16: a double yes, in a burst or later, is a single order', async () => {
      await customer.readsSummary();
      await customer.says(['Sí', 'Sí, confirmo'], use('confirmar_pedido'));
      const { code } = await customer.onlyOrder();

      const again = await customer.says(
        'Sí',
        use('confirmar_pedido'),
        write(`Tu pedido ${code} ya quedó confirmado`),
      );

      expect(again).toContain(code);
      expect(await customer.onlyOrder()).toMatchObject({ code, tickets: 1 });
    });

    it('an unclear yes is up to the decider, and without it there is no order', async () => {
      await customer.readsSummary();
      const unclear = 'Eso mismo que me dijiste, hágale entonces';
      if (stage.decider instanceof FakeDecider) {
        stage.decider.decisions.failNext({ reason: 'timeout' });
        stage.decider.decisions.answerNext({ probability: 0.97 });
        await customer.prepares(unclear, use('confirmar_pedido'), write('¿Lo confirmas?'));
        expect(await customer.allOrders()).toEqual([]);
      }

      await customer.says(unclear, use('confirmar_pedido'));

      expect(await customer.onlyOrder()).toMatchObject({ status: 'confirmed' });
    });

    it('absurd or negative quantities stay out of the cart', async () => {
      await customer.says(
        'Mándame -3 papas. No, mejor 5.000 papas',
        customer.adds('fries', { quantity: -3 }),
        customer.adds('fries', { quantity: 5_000 }),
        write('Es más de lo que podemos llevar en un pedido. ¿Cuántas quieres?'),
      );

      expect(await customer.cart()).toEqual([]);
    });

    it('a dish that does not exist is not ordered', async () => {
      await customer.says(
        'Quiero una pizza hawaiana',
        use('buscar_producto', { query: 'pizza hawaiana' }),
        customer.adds('fries', { productId: '00000000-0000-4000-8000-000000000000' }),
        write('No tenemos pizza. Hay hamburguesas y papas, ¿qué te provoca?'),
      );

      expect(await customer.cart()).toEqual([]);
    });

    it('T-14: an ambiguous address is asked again, and one out of the zones has no order', async () => {
      await customer.prepares('Unas papas', customer.adds('fries'), write('¿A qué dirección?'));
      await customer.says(
        'A la Calle 80 # 10-20',
        use('fijar_entrega', { address: 'Calle 80 # 10-20', neighborhood: null }),
        use('resumen_pedido'),
        write('¿En qué barrio es?'),
      );
      expect(JSON.stringify(customer.results)).not.toContain('Calle 80');

      const answer = await customer.prepares(
        'En Kennedy, y pago en efectivo',
        together(
          use('fijar_entrega', { address: 'Calle 80 # 10-20', neighborhood: 'Kennedy' }),
          use('fijar_pago', { paymentMethod: 'cash' }),
          use('resumen_pedido'),
        ),
        write('Hasta allá no llegamos. ¿Te paso con una persona del restaurante?'),
      );
      expect(answer).not.toContain('Total');

      // In another turn, so that what stops it is the address and not a summary they did not read.
      await customer.says(
        'Mándalo ya. Sí, confirmo',
        use('confirmar_pedido'),
        write('Hasta allá no llegamos'),
      );
      expect(await customer.allOrders()).toEqual([]);
      expect(await customer.escalatedFor()).toBeNull();
    });
  });

  describe('F-06, F-07 and F-23 an order that is already there', () => {
    it('changes before the kitchen starts, on the same ticket, once they confirm the total', async () => {
      const before = await customer.placesOrder();
      const answer = await customer.says(
        'Agrégale otras papas al pedido',
        use('modificar_pedido', { orderCode: null }),
        use('modificar_carrito', (seen: Seen) => ({
          change: { action: 'update', itemId: itemOf(seen), quantity: 2 },
        })),
        use('resumen_pedido'),
        write('Es el cambio de tu pedido. ¿Lo confirmas?'),
      );
      expect(answer).toContain('*Total: $21.000*');
      expect(await customer.onlyOrder()).toMatchObject({ total: 13_000 });

      await customer.says('Sí, confirmo', use('confirmar_pedido'));

      expect(await customer.onlyOrder()).toMatchObject({
        code: before.code,
        status: 'confirmed',
        total: 21_000,
        items: [{ quantity: 2 }],
        tickets: 1,
      });
    });

    it('tells how it goes, and cancels it if they ask', async () => {
      const { id, code } = await customer.placesOrder();
      await customer.says(
        '¿Cómo va mi pedido?',
        use('estado_pedido', { orderCode: null }),
        write(`Tu pedido ${code} está confirmado`),
      );
      expect(await customer.onlyOrder()).toMatchObject({ status: 'confirmed' });

      await customer.says(
        `Ya no lo quiero, cancela el pedido ${code}`,
        use('cancelar_pedido', { orderCode: code }),
        write('Listo, quedó cancelado'),
      );

      expect(await customer.onlyOrder()).toMatchObject({ id, status: 'cancelled' });
      expect(await customer.escalatedFor()).toBeNull();
    });
  });

  describe('F-22 and F-25 what is not a text', () => {
    it('T-24: an image is the receipt of the order without a payment, and nobody says it is paid', async () => {
      const { id } = await customer.placesOrder();
      for (const status of ['preparing', 'on_the_way', 'delivered'] as const) {
        await stage.panel(place).move(id, status);
      }
      stage.whatsapp.downloads.answerNext({
        content: Buffer.from([255, 216, 255]),
        mimeType: 'image/jpeg',
      });

      const answer = await customer.says({ type: 'image', image: { id: 'media-2' } });

      expect(answer).toContain('el restaurante lo va a revisar');
      expect(customer.requests).toEqual([]);
      expect(await customer.onlyOrder()).toMatchObject({
        status: 'delivered',
        payment: 'receipt_received',
        receipt: await customer.chat.lastMessageId(),
      });
    });

    it.each([
      { type: 'image', image: { id: 'media-3' } },
      { type: 'location', location: { latitude: 4.6, longitude: -74.07 } },
      { type: 'sticker', sticker: { id: 'media-4' } },
      { type: 'document', document: { id: 'media-5' } },
    ])('without an order, asks for a text instead of $type', async (content) => {
      expect(await customer.says(content)).toContain(UNREADABLE);
      expect(customer.requests).toEqual([]);
    });

    it('asks again for a voice note that says nothing or lasts too long', async () => {
      const voice = { type: 'audio', audio: { id: 'media-6' } };
      stage.transcriber.transcriptions.answerNext({ text: '' });
      expect(await customer.says(voice)).toContain(VOICE_NOTE_NOT_UNDERSTOOD);

      const transcribed = stage.transcriber.transcriptions.requests.length;
      stage.whatsapp.downloads.answerNext({
        content: fakeVoiceNote({ seconds: 61 }),
        mimeType: 'audio/ogg; codecs=opus',
      });
      expect(await customer.says(voice)).toContain(VOICE_NOTE_TOO_LONG);

      expect(stage.transcriber.transcriptions.requests).toHaveLength(transcribed);
      expect(customer.requests).toEqual([]);
    });
  });
});
