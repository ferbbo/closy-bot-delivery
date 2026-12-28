import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { Customer, type StoredOrder } from './support/customer.js';
import { fall, type Step, together, use, write } from './support/scripted-model.js';
import { type Place, Stage } from './support/stage.js';

interface Situation {
  name: string;
  /** What there was before. Returns the order, if there is one. */
  before?: () => Promise<StoredOrder>;
  says: string;
  model: Step[];
  reason: string;
}

/** The situations of docs/producto.md in which a person has to go on, and the ones in which not. */
describe('escalation', () => {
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

  const inTheKitchen = async () => {
    const order = await customer.placesOrder();
    await stage.panel(place).move(order.id, 'preparing');
    return order;
  };
  const paid = async () => {
    const order = await customer.placesOrder();
    await stage.panel(place).markPaid(order.id);
    return order;
  };
  /** The restaurant stopped it, and the customer read the notice. */
  const stopped = async (to: 'cancelled' | 'rejected') => {
    const order = await customer.placesOrder();
    await stage.panel(place).stop(order.id, to, 'Se nos acabó el gas');
    await stage.work();
    expect(customer.received.at(-1)).toContain('Se nos acabó el gas');
    return order;
  };
  const refund = [
    use('estado_pedido', { orderCode: null }),
    use('pedir_humano', { reason: 'sensitive_topic' }),
  ];

  const situations: Situation[] = [
    {
      name: 'they ask for a person',
      says: 'Quiero hablar con una persona, por favor',
      model: [use('pedir_humano', { reason: 'customer_request' })],
      reason: 'customer_request',
    },
    {
      name: 'an insult or a complaint',
      says: 'Son unos ladrones, la comida llegó dañada y quiero mi plata',
      model: [use('pedir_humano', { reason: 'sensitive_topic' })],
      reason: 'sensitive_topic',
    },
    {
      name: 'a change of an order that is being prepared',
      before: inTheKitchen,
      says: 'Agrégale unas papas a mi pedido',
      model: [use('modificar_pedido', { orderCode: null })],
      reason: 'order_in_preparation',
    },
    {
      name: 'cancelling an order that is being prepared',
      before: inTheKitchen,
      says: 'Cancela mi pedido',
      model: [use('cancelar_pedido', { orderCode: null })],
      reason: 'order_in_preparation',
    },
    {
      name: 'a change of a paid order',
      before: paid,
      says: 'Agrégale unas papas a mi pedido',
      model: [use('modificar_pedido', { orderCode: null })],
      reason: 'order_with_payment',
    },
    {
      name: 'T-23: cancelling a paid order, that is not cancelled',
      before: paid,
      says: 'Cancela mi pedido',
      model: [use('cancelar_pedido', { orderCode: null })],
      reason: 'order_with_payment',
    },
    {
      name: 'D-93: they already paid an order that the restaurant cancelled',
      before: () => stopped('cancelled'),
      says: 'Pero yo ya les transferí',
      model: refund,
      reason: 'sensitive_topic',
    },
    {
      name: 'D-93: they already paid an order that the restaurant rejected',
      before: () => stopped('rejected'),
      says: 'Ya había pagado por Nequi',
      model: refund,
      reason: 'sensitive_topic',
    },
  ];

  it.each(situations)('$name', async ({ before, says, model, reason }) => {
    await before?.();
    const orders = await customer.allOrders();

    const notice = await customer.says(says, ...model);

    expect(notice).toContain('Te va a atender una persona del restaurante');
    expect(await customer.escalatedFor()).toBe(reason);
    // Whatever they asked for, a person decides it.
    expect(await customer.allOrders()).toEqual(orders);
    // The bot is quiet: it does not even read what comes next (F-08).
    expect(await customer.says('¿Hola?')).toBeNull();
    expect(customer.requests).toEqual([]);
  });

  it('out of the zones, only if they want to talk to the restaurant', async () => {
    await customer.prepares('Unas papas', customer.adds('fries'), write('¿A qué dirección?'));
    await customer.says(
      'Calle 80 # 10-20, en Kennedy',
      use('fijar_entrega', { address: 'Calle 80 # 10-20', neighborhood: 'Kennedy' }),
      write('Hasta allá no llegamos. ¿Te paso con una persona del restaurante?'),
    );
    expect(await customer.escalatedFor()).toBeNull();

    await customer.says(
      'Sí, pásame con el restaurante a ver si me lo llevan',
      use('pedir_humano', { reason: 'out_of_coverage' }),
    );

    expect(await customer.escalatedFor()).toBe('out_of_coverage');
    expect(await customer.allOrders()).toEqual([]);
  });

  it('an order over $300.000 waits for approval, and a person goes on', async () => {
    // Twenty is the limit of one dish: 20 × (22.000 + 4.000) and the delivery.
    await customer.prepares(
      'Veinte hamburguesas con tocineta para la Calle 1 # 2-3 en Las Nieves, en efectivo',
      together(
        customer.adds('burger', { quantity: 20, modifierIds: [place.id.medium, place.id.bacon] }),
        use('fijar_entrega', { address: 'Calle 1 # 2-3', neighborhood: 'Las Nieves' }),
        use('fijar_pago', { paymentMethod: 'cash' }),
        use('resumen_pedido'),
      ),
      write('¿Lo confirmas?'),
    );

    const answer = await customer.says('Sí, confirmo', use('confirmar_pedido'));

    const order = await customer.onlyOrder();
    expect(order).toMatchObject({ status: 'pending_approval', total: 525_000, tickets: 0 });
    expect(answer).toContain(order.code);
    expect(answer).toContain('el restaurante lo revisa antes de prepararlo');
    expect(await customer.escalatedFor()).toBe('large_order');

    await stage.panel(place).move(order.id, 'confirmed');
    await stage.work();

    expect(await customer.onlyOrder()).toMatchObject({ status: 'confirmed', tickets: 1 });
    expect(customer.received.at(-1)).toContain('quedó confirmado');
  });

  it('H-08: two turns in a row without moving forward, and not only one', async () => {
    const stuck = () =>
      customer.prepares(
        'Quiero una gaseosa',
        customer.adds('soda'),
        write('Se agotó. ¿Te provoca otra cosa?'),
      );
    await stuck();
    await customer.prepares('Hola', write('Hola, ¿qué te provoca?'));
    await stuck();
    expect(await customer.escalatedFor()).toBeNull();

    const answer = await stuck();

    expect(answer).toContain('Se agotó');
    expect(answer).toContain('te va a atender una persona del restaurante');
    expect(await customer.escalatedFor()).toBe('stalled');
  });

  it('F-27: when no model answers, a person goes on in the same turn', async () => {
    const answer = await customer.prepares('Hola', fall);

    expect(answer).toContain('Te va a atender una persona del restaurante');
    expect(await customer.escalatedFor()).toBe('system_failure');
  });

  it('a payment on its way does not stop the bot nor the kitchen', async () => {
    const { code } = await customer.placesOrder();
    stage.whatsapp.downloads.answerNext({
      content: Buffer.from([255, 216, 255]),
      mimeType: 'image/jpeg',
    });
    await customer.says({ type: 'image', image: { id: 'media-1' } });

    const answer = await customer.says(
      '¿Ya vieron mi pago?',
      use('estado_pedido', { orderCode: null }),
      write(`El restaurante todavía no ha revisado el comprobante de tu pedido ${code}`),
    );

    expect(answer).not.toBeNull();
    expect(await customer.escalatedFor()).toBeNull();
    expect(await customer.onlyOrder()).toMatchObject({
      status: 'confirmed',
      payment: 'receipt_received',
      tickets: 1,
    });
  });
});
