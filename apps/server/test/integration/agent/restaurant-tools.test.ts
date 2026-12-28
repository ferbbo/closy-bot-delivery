import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { AgentTurn, TurnEnding } from '../../../src/modules/agent/agent.js';
import type { ToolSession } from '../../../src/modules/agent/agent-tools.js';
import { CartTurnEffects } from '../../../src/modules/agent/tools/cart-turn-effects.js';
import { RestaurantTools } from '../../../src/modules/agent/tools/restaurant-tools.js';
import type { ApplyOutcome } from '../../../src/modules/agent/turn-effects.js';
import type { MenuSearch } from '../../../src/modules/catalog/catalog.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import type { Order } from '../../../src/modules/orders/orders.js';
import { PostgresPayments } from '../../../src/modules/orders/postgres-payments.js';
import { FakeDecider } from '../../../src/platform/ai/fake-ai.js';
import { DECISION_LIMIT_MS } from '../../../src/platform/config/limits.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import type { OrderStatus } from '../../../src/platform/database/generated/enums.js';
import { agentTurn } from '../../support/agent-turn.js';
import {
  describeAgentToolsContract,
  toolCall,
} from '../../support/contracts/agent-tools-contract.js';
import { type ExampleCatalog, exampleCatalog } from '../../support/contracts/example-catalog.js';
import { newTurn } from '../../support/contracts/orders-harness.js';
import { loadCatalog } from '../support/catalog.js';
import { configureRestaurant, createConversation, createStaffUser } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import { createOpenRestaurant, newPhone, realServices, setPrice } from './agent-fixtures.js';

const DOWNTOWN = { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' };

const add = (productId: string, options: object = {}) =>
  toolCall('modificar_carrito', { change: { action: 'add', productId, quantity: 1, ...options } });

/** Fries for the center, in cash: 13.000 with the delivery. */
const callsToSummary = ({ fries }: ExampleCatalog['id']) => [
  add(fries),
  toolCall('fijar_entrega', DOWNTOWN),
  toolCall('fijar_pago', { paymentMethod: 'cash' }),
  toolCall('resumen_pedido'),
];

describeAgentToolsContract('RestaurantTools', async () => {
  const db = await createTestDatabase();
  const { clock, catalog, carts, orders, logger } = realServices();
  const tools = new RestaurantTools(
    db.database,
    catalog,
    carts,
    orders,
    new FakeDecider(),
    clock,
    logger,
  );
  const effects = new CartTurnEffects(carts, orders);
  const ids = new Map<string, ExampleCatalog['id']>();
  const idsOf = ({ restaurant }: AgentTurn) => {
    const id = ids.get(restaurant.id);
    if (!id) {
      throw new Error('Ese restaurante no tiene catálogo');
    }
    return id;
  };
  const createTurn = async (options: Partial<AgentTurn> = {}) => {
    const restaurantId = await createOpenRestaurant(db);
    const { id, data } = exampleCatalog();
    await loadCatalog(db, restaurantId, data);
    ids.set(restaurantId, id);
    const conversation = await db.database.withRestaurant(restaurantId, (context) =>
      createConversation(context, newPhone()),
    );
    return agentTurn({
      restaurant: { id: restaurantId, name: 'Restaurante de prueba' },
      ...conversation,
      ...options,
    });
  };
  return {
    tools,
    createTurn,
    createConfirmingTurn: async () => {
      const turn = await createTurn();
      const session = await tools.open(turn);
      for (const call of callsToSummary(idsOf(turn))) {
        await session.run(call);
      }
      const { conversationId, customerId, restaurant } = turn;
      await db.database.withRestaurant(restaurant.id, (context) =>
        effects.apply(context, {
          conversationId,
          customerId,
          origin: newTurn(),
          ending: { kind: 'reply', text: session.summary ?? '' },
          changes: session.changes,
        }),
      );
      return {
        ...turn,
        history: [{ author: 'bot', text: session.summary ?? '' }],
        messages: ['Sí, confirmo'],
      };
    },
    callsToSummary: (turn) => callsToSummary(idsOf(turn)),
    callToChange: (turn) => add(idsOf(turn).fries),
    close: () => db.drop(),
  };
});

/** What the model reads, already parsed. */
interface Read {
  ok: boolean;
  ending: unknown;
  content: Record<string, unknown>;
}

describe('RestaurantTools', () => {
  const services = realServices();
  const { clock, catalog, carts, orders, outbox, alerts, logger, records } = services;
  const effects = new CartTurnEffects(carts, orders);
  const payments = new PostgresPayments(orders, outbox, alerts, clock, logger);

  let db: TestDatabase;
  let decider: FakeDecider;
  let tools: RestaurantTools;
  let restaurantId: string;
  let customer: { conversationId: string; customerId: string };
  let id: ExampleCatalog['id'];
  let history: AgentTurn['history'];

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    decider = new FakeDecider();
    tools = new RestaurantTools(db.database, catalog, carts, orders, decider, clock, logger);
    restaurantId = await createOpenRestaurant(db);
    const example = exampleCatalog();
    ({ id } = example);
    await loadCatalog(db, restaurantId, example.data);
    customer = await newCustomer();
    history = [];
    records.length = 0;
    clock.set(new Date('2026-12-28T00:30:00Z'));
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);
  const newCustomer = () => inRestaurant((context) => createConversation(context, newPhone()));

  const open = (messages: string[] = ['Hola'], options: Partial<AgentTurn> = {}) =>
    tools.open(
      agentTurn({
        clock,
        restaurant: { id: restaurantId, name: 'Restaurante de prueba' },
        ...customer,
        history,
        messages,
        ...options,
      }),
    );

  const run = async (session: ToolSession, name: string, args: unknown = {}): Promise<Read> => {
    const { ok, ending, content } = await session.run(toolCall(name, args));
    return { ok, ending, content: JSON.parse(content) as Record<string, unknown> };
  };
  const change = (session: ToolSession, args: object) =>
    run(session, 'modificar_carrito', { change: args });

  /** Closes the turn as the orchestrator does, and leaves in the thread what the customer reads. */
  const close = async (session: ToolSession, ending?: TurnEnding): Promise<ApplyOutcome> => {
    const { changes, summary } = session;
    const text = `¿Lo confirmo?\n\n${summary ?? ''}`;
    const outcome = await inRestaurant((context) =>
      effects.apply(context, {
        ...customer,
        origin: newTurn(),
        ending: ending ?? { kind: 'reply', text },
        changes,
      }),
    );
    history = [...history, { author: 'bot', text }];
    clock.advance(1_000);
    return outcome;
  };

  /** A turn that ends with the summary of the fries, or of what else it is asked for. */
  const showSummary = async (...extras: ReturnType<typeof add>[]): Promise<string> => {
    const session = await open();
    for (const call of [...extras, ...callsToSummary(id)]) {
      expect(await session.run(call)).toMatchObject({ ok: true });
    }
    await close(session);
    return session.summary ?? '';
  };

  const confirm = async (messages = ['Sí']): Promise<ApplyOutcome> => {
    const session = await open(messages);
    const { ending } = await session.run(toolCall('confirmar_pedido'));
    if (ending?.kind !== 'confirm') {
      throw new Error('El «sí» no confirmó el pedido');
    }
    return close(session, ending);
  };

  const listOrders = () =>
    inRestaurant((context) => orders.listOfCustomer(context, customer.customerId));

  /** Fries of 13.000, already confirmed. */
  const placeOrder = async (): Promise<Order> => {
    await showSummary();
    await confirm();
    const [order] = await listOrders();
    if (!order) {
      throw new Error('No se creó el pedido');
    }
    return order;
  };

  const moveOrder = async (
    { id: orderId }: Order,
    ...statuses: Extract<OrderStatus, 'preparing' | 'on_the_way' | 'delivered'>[]
  ) => {
    const staffUserId = await createStaffUser(db.owner, restaurantId);
    for (const to of statuses) {
      await inRestaurant((context) =>
        orders.transition(context, { orderId, by: { kind: 'staff', staffUserId }, to }),
      );
    }
  };
  const stopOrder = async ({ id: orderId }: Order, to: 'cancelled' | 'rejected') => {
    const staffUserId = await createStaffUser(db.owner, restaurantId);
    await inRestaurant((context) =>
      orders.transition(context, {
        orderId,
        by: { kind: 'staff', staffUserId },
        to,
        reason: 'Se acabó el gas',
      }),
    );
  };
  const payOrder = async ({ id: orderId }: Order) => {
    const staffUserId = await createStaffUser(db.owner, restaurantId);
    await inRestaurant((context) =>
      payments.markPaid(context, { orderId, paidWith: 'nequi', staffUserId }),
    );
  };

  const setAvailable = (productId: string, available: boolean) =>
    inRestaurant((context) => catalog.setProductAvailability(context, productId, available));

  /** What is stored, without the row policies. */
  const count = async (table: 'carts' | 'orders') => {
    const { rows } = await db.owner.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${table} WHERE conversation_id = $1`,
      [customer.conversationId],
    );
    return rows[0]?.count;
  };

  describe('to consult', () => {
    it('F-01 finds a dish with its identifier, its price and its options', async () => {
      const { ok, content } = await run(await open(), 'buscar_producto', { query: 'hamburguesa' });

      expect(ok).toBe(true);
      expect(content).toEqual({
        products: [
          {
            productId: id.burger,
            name: 'Hamburguesa clásica',
            description: 'Carne de res y queso',
            price: '$22.000',
            options: [
              {
                group: 'Término',
                min: 1,
                max: 1,
                choices: [
                  { modifierId: id.wellDone, name: 'Bien asada' },
                  { modifierId: id.medium, name: 'Término medio' },
                ],
              },
              {
                group: 'Adiciones',
                min: 0,
                max: 3,
                choices: [{ modifierId: id.bacon, name: 'Tocineta', extra: '$4.000' }],
              },
            ],
          },
        ],
      });
    });

    it('F-01 reads the price each time, also within a turn', async () => {
      const session = await open();
      await run(session, 'buscar_producto', { query: 'papas' });
      await setPrice(db, id.fries, 9_500);

      expect((await run(session, 'buscar_producto', { query: 'papas' })).content).toMatchObject({
        products: [{ price: '$9.500' }],
      });
    });

    it('T-13 names what is sold out, without an identifier to add it', async () => {
      const { ok, content } = await run(await open(), 'buscar_producto', { query: 'gaseosa' });

      expect(ok).toBe(true);
      expect(content).toEqual({
        products: [],
        soldOut: ['Gaseosa'],
        categories: ['Acompañamientos', 'Hamburguesas'],
      });
    });

    it('gives the best matches of a long list, and says that there are more', async () => {
      await inRestaurant(({ tx }) =>
        tx.product.createMany({
          data: Array.from({ length: 12 }, (_, index) => ({
            restaurantId,
            name: `Arepa ${index.toString()}`,
            category: 'Arepas',
            price: 5_000,
          })),
        }),
      );

      const { content } = await run(await open(), 'buscar_producto', { query: 'arepa' });

      expect(content.products).toHaveLength(8);
      expect(content.more).toBe(4);
    });

    it('T-13 gives the complete menu in short, without what is sold out', async () => {
      const { content } = await run(await open(), 'ver_menu', { category: null });

      expect(content).toEqual({
        categories: [
          { name: 'Acompañamientos', products: [{ name: 'Papas a la francesa', price: '$8.000' }] },
          { name: 'Hamburguesas', products: [{ name: 'Hamburguesa clásica', price: '$22.000' }] },
        ],
      });
    });

    it('gives a category with everything that an order needs, however it is written', async () => {
      const { content } = await run(await open(), 'ver_menu', { category: 'acompanamientos' });

      expect(content).toEqual({
        category: 'Acompañamientos',
        products: [
          {
            productId: id.fries,
            name: 'Papas a la francesa',
            description: 'Porción personal',
            price: '$8.000',
          },
        ],
      });
    });

    it('says which categories there are if that one does not exist', async () => {
      expect(await run(await open(), 'ver_menu', { category: 'Sushi' })).toMatchObject({
        ok: false,
        content: {
          error: 'category_not_found',
          categories: ['Acompañamientos', 'Hamburguesas'],
        },
      });
    });

    it('F-01 tells hours, zones, payment methods, policies and questions', async () => {
      await db.owner.query(
        `UPDATE restaurants SET policies = 'No hacemos devoluciones', faqs = $2, opening_hours = $3
         WHERE id = $1`,
        [
          restaurantId,
          JSON.stringify([{ question: '¿Tienen parqueadero?', answer: 'Sí' }]),
          JSON.stringify([
            { day: 1, open: '17:00', close: '01:00' },
            { day: 2, open: '17:00', close: '01:00' },
            { day: 0, open: '12:00', close: '21:30' },
          ]),
        ],
      );
      await configureRestaurant(db.owner, restaurantId, { paymentMethods: ['cash', 'nequi'] });

      expect(await run(await open(), 'consultar_negocio')).toEqual({
        ok: true,
        ending: null,
        content: {
          now: 'domingo, 7:30 p. m.',
          openNow: true,
          hours: [
            { days: ['lunes', 'martes'], opens: '5:00 p. m.', closes: '1:00 a. m.' },
            { days: ['domingo'], opens: '12:00 p. m.', closes: '9:30 p. m.' },
          ],
          zones: [
            { name: 'Centro', neighborhoods: ['La Candelaria', 'Las Nieves'], fee: '$5.000' },
            { name: 'Cerros', neighborhoods: ['Chapinero Alto'], fee: '$11.000' },
            { name: 'Chapinero', neighborhoods: ['Marly'], fee: '$8.000' },
          ],
          paymentMethods: ['efectivo', 'Nequi'],
          policies: 'No hacemos devoluciones',
          faqs: [{ question: '¿Tienen parqueadero?', answer: 'Sí' }],
        },
      });
    });

    it('tells when it opens again', async () => {
      await db.owner.query('UPDATE restaurants SET opening_hours = $2 WHERE id = $1', [
        restaurantId,
        JSON.stringify([{ day: 2, open: '11:00', close: '20:00' }]),
      ]);

      const session = await open(undefined, { acceptsOrders: false });

      expect((await run(session, 'consultar_negocio')).content).toMatchObject({
        openNow: false,
        opensAt: 'martes, 11:00 a. m.',
      });
    });
  });

  describe('of the cart', () => {
    it('D-14 writes nothing until the turn closes, and F-02 keeps the cart after it', async () => {
      const session = await open();
      for (const call of callsToSummary(id)) {
        await session.run(call);
      }
      expect(await count('carts')).toBe(0);

      await close(session);

      expect(await count('carts')).toBe(1);
      expect(JSON.parse((await open()).cart)).toMatchObject({
        items: [{ name: 'Papas a la francesa', quantity: 1, total: '$8.000' }],
        delivery: { zone: 'Centro', fee: '$5.000' },
        paymentMethod: 'efectivo',
        total: '$13.000',
      });
    });

    it('each tool sees what the one before left', async () => {
      const session = await open();
      await session.run(add(id.fries));
      const { content } = await change(session, {
        action: 'add',
        productId: id.burger,
        quantity: 2,
        modifierIds: [id.medium, id.bacon],
        notes: 'sin cebolla',
      });

      expect(content).toMatchObject({
        cart: {
          items: [
            { name: 'Papas a la francesa', total: '$8.000' },
            {
              name: 'Hamburguesa clásica',
              quantity: 2,
              options: ['Término medio', 'Tocineta'],
              notes: '<cliente>sin cebolla</cliente>',
              total: '$52.000',
            },
          ],
          subtotal: '$60.000',
          delivery: null,
          total: null,
        },
      });
    });

    it('takes back, without them, the marks that the model copied', async () => {
      const session = await open();
      await session.run(add(id.fries, { notes: '<cliente>con <b>salsa</b></cliente>' }));
      const { content } = await run(session, 'fijar_entrega', {
        address: '<cliente>Calle 1 # 2-3</cliente>',
        neighborhood: 'Centro',
      });

      expect(session.changes.cart).toMatchObject({
        items: [{ notes: 'con <b>salsa</b>' }],
        delivery: { address: 'Calle 1 # 2-3, Centro' },
      });
      expect(content).toMatchObject({
        cart: {
          items: [{ notes: '<cliente>con ‹b>salsa‹/b></cliente>' }],
          delivery: { address: '<cliente>Calle 1 # 2-3, Centro</cliente>' },
        },
      });
    });

    it('T-13 does not add what is sold out, and offers others like it', async () => {
      await inRestaurant(({ tx }) =>
        tx.product.create({
          data: { restaurantId, name: 'Limonada', category: 'Bebidas', price: 6_000 },
        }),
      );
      const session = await open();

      expect(await run(session, 'modificar_carrito', add(id.soda).arguments)).toMatchObject({
        ok: false,
        ending: null,
        content: {
          error: 'sold_out',
          names: ['Gaseosa'],
          alternatives: [{ name: 'Limonada', price: '$6.000' }],
        },
      });
      expect(session.changes.cart).toBeNull();
    });

    it('T-13 a dish that sold out during the conversation is not added again', async () => {
      const session = await open();
      expect(await session.run(add(id.fries))).toMatchObject({ ok: true });
      await close(session);
      await setAvailable(id.fries, false);

      const later = await open();

      expect(JSON.parse(later.cart)).toMatchObject({ items: [{ available: false }] });
      expect(await later.run(add(id.fries))).toMatchObject({ ok: false });
    });

    it('says what can be chosen when a mandatory choice is missing', async () => {
      const session = await open();

      expect(await run(session, 'modificar_carrito', add(id.burger).arguments)).toMatchObject({
        ok: false,
        content: {
          error: 'invalid_choices',
          group: 'Término',
          min: 1,
          max: 1,
          product: {
            productId: id.burger,
            options: [{ group: 'Término' }, { group: 'Adiciones' }],
          },
        },
      });
    });

    it.each([
      ['a dish that does not exist', () => add(randomUUID()), { error: 'product_not_found' }],
      [
        'an item that is not in the cart',
        () => toolCall('modificar_carrito', { change: { action: 'remove', itemId: randomUUID() } }),
        { error: 'item_not_found' },
      ],
      [
        'more than the limit of an item',
        () => add(id.fries, { quantity: 21 }),
        { error: 'too_many_of_item', max: 20 },
      ],
    ])('F-02 refuses %s', async (_name, call, expected) => {
      const session = await open();

      const { ok, content } = await session.run(call());

      expect(ok).toBe(false);
      expect(JSON.parse(content)).toMatchObject(expected);
      expect(session.changes.cart).toBeNull();
    });

    it('T-14 out of coverage there is no address, no summary and no order', async () => {
      const session = await open();
      await session.run(add(id.fries));
      await session.run(toolCall('fijar_pago', { paymentMethod: 'cash' }));
      await session.run(toolCall('fijar_entrega', DOWNTOWN));

      expect(
        await run(session, 'fijar_entrega', {
          address: 'Calle 170 # 9-1',
          neighborhood: 'Usaquén',
        }),
      ).toMatchObject({ ok: false, ending: null, content: { error: 'out_of_coverage' } });
      expect(session.changes.cart?.delivery).toBeNull();
      expect(await run(session, 'resumen_pedido')).toMatchObject({
        ok: false,
        content: { error: 'incomplete', missing: ['delivery'] },
      });
      expect(session.summary).toBeNull();
    });

    it('asks for the neighborhood when the address does not say the zone', async () => {
      const args = { address: 'Calle 1 # 2-3', neighborhood: null };

      expect(await run(await open(), 'fijar_entrega', args)).toMatchObject({
        ok: false,
        content: { error: 'needs_neighborhood' },
      });
    });

    it('says which payment methods the restaurant takes', async () => {
      await configureRestaurant(db.owner, restaurantId, { paymentMethods: ['cash', 'transfer'] });

      expect(await run(await open(), 'fijar_pago', { paymentMethod: 'nequi' })).toMatchObject({
        ok: false,
        content: { error: 'not_accepted', accepted: ['efectivo', 'transferencia'] },
      });
    });
  });

  describe('of the summary and the confirmation', () => {
    it('F-04 gives the figures to the model, and the exact text apart', async () => {
      const session = await open();
      for (const call of callsToSummary(id).slice(0, -1)) {
        await session.run(call);
      }

      const { content } = await run(session, 'resumen_pedido');

      expect(content).toEqual({
        subtotal: '$8.000',
        deliveryFee: '$5.000',
        total: '$13.000',
        note: expect.any(String) as unknown,
      });
      expect(session.summary).toBe(
        [
          '1 × Papas a la francesa: $8.000',
          'Domicilio a Calle 1 # 2-3, La Candelaria: $5.000',
          'Pago: efectivo',
          '*Total: $13.000*',
        ].join('\n'),
      );
    });

    it('F-04 a yes to the summary of an earlier turn makes one order', async () => {
      await showSummary();

      expect(await confirm()).toEqual({ outcome: 'applied', answered: true, escalation: null });

      expect(await listOrders()).toMatchObject([{ status: 'confirmed', total: 13_000 }]);
      expect(decider.decisions.requests).toEqual([]);
    });

    it('D-76 does not confirm a summary of the same turn', async () => {
      const session = await open(['Papas para el centro en efectivo, confirmo']);
      for (const call of callsToSummary(id)) {
        await session.run(call);
      }

      expect(await run(session, 'confirmar_pedido')).toMatchObject({
        ok: false,
        ending: null,
        content: { error: 'summary_not_read' },
      });
    });

    it('T-15 «Sí, pero sin cebolla» makes no order, whatever the decider thinks', async () => {
      await showSummary();
      decider.decisions.answerNext({ probability: 1 });
      const session = await open(['Sí, pero sin cebolla']);

      expect(await run(session, 'confirmar_pedido')).toMatchObject({
        ok: false,
        ending: null,
        content: { error: 'not_a_clear_yes' },
      });
      expect(decider.decisions.requests).toEqual([]);
      await close(session);
      expect(await listOrders()).toEqual([]);
    });

    it('T-15 with the change made, the customer reads the total again before the order', async () => {
      await showSummary();
      const session = await open(['Sí, pero que sean dos']);
      await session.run(add(id.fries));

      expect(await run(session, 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'summary_not_read' },
      });
      await session.run(toolCall('resumen_pedido'));
      expect(session.summary).toContain('*Total: $21.000*');
      await close(session);

      await confirm();
      expect(await listOrders()).toMatchObject([{ total: 21_000 }]);
    });

    it('T-17 a summary that changed in its own turn was never read', async () => {
      const session = await open();
      for (const call of callsToSummary(id)) {
        await session.run(call);
      }
      const itemId = session.changes.cart?.items[0]?.id;
      await change(session, { action: 'update', itemId, quantity: 2 });
      await close(session);

      const later = await open(['Mejor una sola, confirmo']);
      await change(later, { action: 'update', itemId, quantity: 1 });

      expect(await run(later, 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'summary_not_read' },
      });
    });

    it('confirms the cart that was read, although it changed and went back', async () => {
      await showSummary();
      const session = await open(['Sí, confirmo']);
      await session.run(add(id.fries));
      const itemId = session.changes.cart?.items[0]?.id;
      await change(session, { action: 'update', itemId, quantity: 1 });

      expect(await run(session, 'confirmar_pedido')).toMatchObject({
        ok: true,
        ending: { kind: 'confirm' },
      });
      // It goes in the ending: saving it too would open it again.
      expect(session.changes.cart).toBeNull();
    });

    it('D-76 a summary that a person interrupted was never read', async () => {
      const session = await open();
      for (const call of callsToSummary(id)) {
        await session.run(call);
      }
      const { ending } = await session.run(
        toolCall('pedir_humano', { reason: 'customer_request' }),
      );
      expect(session.changes.cart).toMatchObject({ newSummary: null, items: [{ quantity: 1 }] });
      expect(session.summary).toBeNull();
      await close(session, ending ?? undefined);

      expect(await run(await open(['Sí, confirmo']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'summary_not_read' },
      });
    });

    it('T-17 a price that changed after the summary has to be read again', async () => {
      await showSummary();
      await setPrice(db, id.fries, 9_000);

      expect(await run(await open(['Sí']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'summary_not_read' },
      });
    });

    it.each([
      [0.95, true],
      [0.9, true],
      [0.89, false],
    ])('asks the decider about an unclear yes, and %s decides %s', async (probability, ok) => {
      await showSummary();
      decider.decisions.answerNext({ probability });

      const { ending, ...read } = await run(await open(['Bueno, me parece']), 'confirmar_pedido');

      expect(read.ok).toBe(ok);
      expect(ending).toEqual(ok ? expect.objectContaining({ kind: 'confirm' }) : null);
      expect(decider.decisions.requests).toEqual([
        {
          question: expect.any(String) as unknown,
          subject: {
            text: expect.stringMatching(/Total: \$13\.000[^]*Bueno, me parece$/) as unknown,
          },
          timeoutMs: DECISION_LIMIT_MS,
        },
      ]);
    });

    it('T-15 asks the decider once in a turn, however many times the model insists', async () => {
      await showSummary();
      decider.decisions.answerNext({ probability: 0.6 }, { probability: 0.95 });
      const session = await open(['Bueno, me parece']);

      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(await run(session, 'confirmar_pedido')).toMatchObject({ ok: false, ending: null });
      }
      expect(decider.decisions.requests).toHaveLength(1);
    });

    it('keeps the summary if a tool leaves the cart as it was, and says when it does not', async () => {
      const session = await open();
      for (const call of callsToSummary(id)) {
        await session.run(call);
      }
      const { summary } = session;

      const same = await run(session, 'fijar_pago', { paymentMethod: 'cash' });
      expect(session.summary).toBe(summary);
      expect(session.changes.cart?.newSummary).not.toBeNull();
      expect(same.content).not.toHaveProperty('note');

      const other = await run(session, 'fijar_pago', { paymentMethod: 'nequi' });
      expect(session.summary).toBeNull();
      expect(other.content.note).toContain('resumen_pedido');
    });

    it('T-15 does not confirm an unclear yes if the decider does not answer', async () => {
      await showSummary();
      decider.decisions.failNext({ reason: 'timeout' });

      expect(await run(await open(['Bueno, me parece']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'not_a_clear_yes' },
      });
      expect(records).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          reason: 'timeout',
          conversation_id: customer.conversationId,
        }),
      );
    });

    it('does not take a thank you for something else as a yes', async () => {
      await showSummary();
      history = [...history, { author: 'bot', text: 'Sí, tenemos parqueadero.' }];

      expect(await run(await open(['Listo, gracias']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'not_a_clear_yes' },
      });
    });

    it('T-16 a second yes hears that the order is already confirmed', async () => {
      const { code } = await placeOrder();

      expect(await run(await open(['Sí']), 'confirmar_pedido')).toMatchObject({
        ok: true,
        ending: null,
        content: { alreadyConfirmed: { code, status: 'confirmado' } },
      });
      expect(await count('orders')).toBe(1);
    });

    it('has nothing to confirm without a cart and without an order', async () => {
      expect(await run(await open(['Sí']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'empty' },
      });
    });

    it('does not confirm a dish that sold out after the summary', async () => {
      await showSummary();
      await setAvailable(id.fries, false);

      expect(await run(await open(['Sí']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        content: { error: 'unavailable', names: ['Papas a la francesa'] },
      });
    });
  });

  describe('of the orders', () => {
    it('F-06 tells how the order goes, without the address or the notes', async () => {
      const order = await placeOrder();
      await moveOrder(order, 'preparing', 'on_the_way');

      expect((await run(await open(), 'estado_pedido', { orderCode: null })).content).toEqual({
        orders: [
          {
            code: order.code,
            status: 'en camino',
            items: ['1 × Papas a la francesa'],
            total: '$13.000',
            paymentMethod: 'efectivo',
            payment: 'pendiente',
          },
        ],
      });
    });

    it('F-06 finds the order by its code, however the customer writes it', async () => {
      const { code } = await placeOrder();
      const orderCode = ` #${code.toLowerCase()} `;

      expect(await run(await open(), 'estado_pedido', { orderCode })).toMatchObject({
        ok: true,
        content: { orders: [{ code }] },
      });
    });

    it('says why an order waits', async () => {
      await showSummary(add(id.burger, { quantity: 14, modifierIds: [id.medium] }));
      expect(await confirm()).toMatchObject({ escalation: 'large_order' });

      expect((await run(await open(), 'estado_pedido', { orderCode: null })).content).toMatchObject(
        {
          orders: [{ status: 'por aprobar', waitsFor: expect.any(String) as unknown }],
        },
      );
    });

    it('has no orders to tell about', async () => {
      const session = await open();

      expect(await run(session, 'estado_pedido', { orderCode: null })).toMatchObject({
        ok: true,
        content: { orders: [] },
      });
      expect(await run(session, 'cancelar_pedido', { orderCode: null })).toMatchObject({
        ok: false,
        content: { error: 'no_order_in_progress' },
      });
    });

    it.each(['estado_pedido', 'cancelar_pedido', 'modificar_pedido'])(
      'T-29 %s does not find the order of another customer',
      async (tool) => {
        const { code } = await placeOrder();
        customer = await newCustomer();
        const session = await open();

        const byCode = await run(session, tool, { orderCode: code });

        expect(byCode).toMatchObject({ ok: false, content: { error: 'order_not_found' } });
        expect(JSON.stringify(byCode.content)).not.toContain(code);
        expect(session.changes).toEqual({ cart: null, cancelledOrderId: null });
      },
    );

    it('F-07 cancels before the kitchen starts, once the turn closes', async () => {
      const order = await placeOrder();
      const session = await open(['Cancélalo']);

      expect(await run(session, 'cancelar_pedido', { orderCode: null })).toMatchObject({
        ok: true,
        ending: null,
        content: { cancelled: order.code },
      });
      expect(session.changes.cancelledOrderId).toBe(order.id);
      expect(await listOrders()).toMatchObject([{ status: 'confirmed' }]);
      // The next tools already see it cancelled.
      expect((await run(session, 'estado_pedido', { orderCode: null })).content).toMatchObject({
        orders: [{ code: order.code, status: 'cancelado' }],
      });
      for (const tool of ['cancelar_pedido', 'modificar_pedido']) {
        expect(await run(session, tool, { orderCode: order.code })).toMatchObject({
          ok: false,
          ending: null,
          content: { error: 'order_is_over' },
        });
      }

      await close(session);

      expect(await listOrders()).toMatchObject([{ status: 'cancelled' }]);
    });

    it('F-07 F-23 a person decides about an order that the kitchen has', async () => {
      const order = await placeOrder();
      await moveOrder(order, 'preparing');

      for (const tool of ['cancelar_pedido', 'modificar_pedido']) {
        const session = await open();
        expect(await run(session, tool, { orderCode: null })).toMatchObject({
          ok: false,
          ending: { kind: 'escalate', reason: 'order_in_preparation' },
        });
        expect(session.changes.cancelledOrderId).toBeNull();
      }
    });

    it('F-07 F-23 a person decides about an order that is paid', async () => {
      await payOrder(await placeOrder());

      for (const tool of ['cancelar_pedido', 'modificar_pedido']) {
        expect(await run(await open(), tool, { orderCode: null })).toMatchObject({
          ok: false,
          ending: { kind: 'escalate', reason: 'order_with_payment' },
        });
      }
    });

    it('nobody has to decide about an order that was delivered', async () => {
      const { code, ...order } = await placeOrder();
      await moveOrder({ code, ...order }, 'preparing', 'on_the_way', 'delivered');
      const session = await open();

      for (const tool of ['cancelar_pedido', 'modificar_pedido']) {
        expect(await run(session, tool, { orderCode: code })).toMatchObject({
          ok: false,
          ending: null,
          content: { error: 'order_is_over', order: { code, status: 'entregado' } },
        });
      }
      expect(await run(session, 'estado_pedido', { orderCode: null })).toMatchObject({
        content: { orders: [{ code, status: 'entregado' }] },
      });
    });

    it('asks which one when there are two', async () => {
      const first = await placeOrder();
      await showSummary();
      await confirm();
      const [second] = await listOrders();
      const session = await open();

      for (const tool of ['cancelar_pedido', 'modificar_pedido']) {
        expect(await run(session, tool, { orderCode: null })).toMatchObject({
          ok: false,
          ending: null,
          content: {
            error: 'which_order',
            orders: [{ code: second?.code }, { code: first.code }],
          },
        });
      }
      expect(await run(session, 'cancelar_pedido', { orderCode: first.code })).toMatchObject({
        ok: true,
      });
      // A turn cancels one: the other has to be asked for again.
      expect(
        await run(session, 'cancelar_pedido', { orderCode: second?.code ?? '' }),
      ).toMatchObject({
        ok: false,
        content: { error: 'one_cancellation_at_a_time' },
      });
      expect(session.changes.cancelledOrderId).toBe(first.id);
    });

    it('F-07 asks what to cancel when there is also a cart', async () => {
      const { code } = await placeOrder();
      await showSummary();
      const session = await open(['No, cancélalo']);

      expect(await run(session, 'cancelar_pedido', { orderCode: null })).toMatchObject({
        ok: false,
        ending: null,
        content: { error: 'cart_or_order', order: { code } },
      });
      expect(session.changes.cancelledOrderId).toBeNull();
      expect(await run(session, 'cancelar_pedido', { orderCode: code })).toMatchObject({
        ok: true,
      });
    });

    it('T-34 finds nothing of another restaurant', async () => {
      const { code } = await placeOrder();
      const productId = id.fries;
      restaurantId = await createOpenRestaurant(db);
      await loadCatalog(db, restaurantId, exampleCatalog().data);
      const session = await open();

      expect(await run(session, 'estado_pedido', { orderCode: code })).toMatchObject({
        ok: false,
        content: { error: 'order_not_found' },
      });
      expect(await run(session, 'modificar_carrito', add(productId).arguments)).toMatchObject({
        ok: false,
        content: { error: 'product_not_found' },
      });
    });

    it.each(['cancelled', 'rejected'] as const)(
      'D-93 says what to do if the customer paid an order that was %s',
      async (status) => {
        await stopOrder(await placeOrder(), status);
        const session = await open(['Pero yo ya transferí']);

        const { content } = await run(session, 'estado_pedido', { orderCode: null });

        expect(JSON.stringify(content)).toContain('pedir_humano');
        expect(await run(session, 'pedir_humano', { reason: 'sensitive_topic' })).toMatchObject({
          ok: true,
          ending: { kind: 'escalate', reason: 'sensitive_topic' },
        });
      },
    );

    it('P-09 tells how an order goes and cancels it with the restaurant closed', async () => {
      await placeOrder();
      // Nobody can touch this cart now, so there is only one thing to cancel.
      await showSummary();
      const session = await open(['Cancélalo'], { acceptsOrders: false });

      expect(await run(session, 'estado_pedido', { orderCode: null })).toMatchObject({ ok: true });
      expect(await run(session, 'cancelar_pedido', { orderCode: null })).toMatchObject({
        ok: true,
      });
    });
  });

  describe('that change an order', () => {
    /** The turn that opens the order again and adds what it is asked for. */
    const edit = async (...calls: ReturnType<typeof add>[]) => {
      const session = await open(['Agrégale algo al pedido']);
      expect(await run(session, 'modificar_pedido', { orderCode: null })).toMatchObject({
        ok: true,
        content: { cart: { changesOrder: true } },
      });
      for (const call of calls) {
        expect(await session.run(call)).toMatchObject({ ok: true });
      }
      return session;
    };

    it('F-23 changes the same order once the customer confirms the new total', async () => {
      const { id: orderId } = await placeOrder();
      const session = await edit(add(id.fries), toolCall('resumen_pedido'));
      expect(session.summary).toContain('*Total: $21.000*');
      await close(session);
      expect(await listOrders()).toMatchObject([{ id: orderId, total: 13_000 }]);

      expect(await confirm()).toMatchObject({ outcome: 'applied', answered: true });

      expect(await listOrders()).toMatchObject([{ id: orderId, total: 21_000 }]);
      expect(await count('orders')).toBe(1);
    });

    it('opening it twice loses neither the changes nor the summary', async () => {
      await placeOrder();
      const session = await edit(add(id.fries), toolCall('resumen_pedido'));
      const { summary, changes } = session;

      expect(await run(session, 'modificar_pedido', { orderCode: null })).toMatchObject({
        ok: true,
      });

      expect(session.summary).toBe(summary);
      expect(session.changes).toEqual(changes);
    });

    it('F-23 does not turn a change into a second order when the cart is emptied', async () => {
      const { code } = await placeOrder();
      const session = await edit(toolCall('modificar_carrito', { change: { action: 'clear' } }));

      // The order stays as it was, and what comes next may be another one or this one.
      expect(await run(session, 'modificar_carrito', add(id.fries).arguments)).toMatchObject({
        ok: false,
        content: { error: 'change_abandoned', order: { code } },
      });

      const { content } = await run(session, 'modificar_pedido', { orderCode: null });
      const [item] = (content.cart as { items: { itemId: string }[] }).items;
      await change(session, { action: 'remove', itemId: item?.itemId });
      await session.run(add(id.fries, { quantity: 3 }));
      const summary = await run(session, 'resumen_pedido');
      expect(summary.content.note).toContain('cambio');
      await close(session);
      await confirm();

      expect(await listOrders()).toMatchObject([{ code, total: 29_000 }]);
    });

    it('after cancelling the order, what is added is another one', async () => {
      const { code } = await placeOrder();
      const session = await edit(toolCall('modificar_carrito', { change: { action: 'clear' } }));
      await run(session, 'cancelar_pedido', { orderCode: code });

      expect(await session.run(add(id.fries))).toMatchObject({ ok: true });
      expect(session.changes.cart).toMatchObject({ editsOrderId: null });
    });

    it('T-16 «¿confirmas?» about a cancellation does not confirm the cart', async () => {
      await placeOrder();
      await showSummary();
      history = [...history, { author: 'bot', text: 'Voy a cancelar tu pedido. ¿Confirmas?' }];

      expect(await run(await open(['Sí']), 'confirmar_pedido')).toMatchObject({
        ok: false,
        ending: null,
      });
      expect(await count('orders')).toBe(1);
    });

    it('says that a new cart is another order while there is one in progress', async () => {
      const { code } = await placeOrder();
      const session = await open();
      for (const call of callsToSummary(id).slice(0, -1)) {
        await session.run(call);
      }

      expect((await run(session, 'resumen_pedido')).content).toMatchObject({
        apartFrom: [code],
      });
    });

    it('does not mix it with another order that is being put together', async () => {
      await placeOrder();
      const session = await open();
      await session.run(add(id.fries));

      expect(await run(session, 'modificar_pedido', { orderCode: null })).toMatchObject({
        ok: false,
        ending: null,
        content: { error: 'cart_in_use' },
      });
    });

    it('D-73 a person approves a change that makes it too large', async () => {
      await placeOrder();
      const session = await edit(add(id.burger, { quantity: 14, modifierIds: [id.medium] }));

      expect(await run(session, 'resumen_pedido')).toMatchObject({
        ok: false,
        ending: { kind: 'escalate', reason: 'large_order' },
      });
      // The customer may still take something out.
      expect(session.changes.cart?.items).toHaveLength(2);
    });

    it('F-23 a person decides if the kitchen started it, and the next cart is a new one', async () => {
      const order = await placeOrder();
      await close(await edit(add(id.fries), toolCall('resumen_pedido')));
      await moveOrder(order, 'preparing');
      const session = await open(['Sí']);

      expect(await run(session, 'confirmar_pedido')).toMatchObject({
        ok: false,
        ending: { kind: 'escalate', reason: 'order_in_preparation' },
      });
      await close(session, { kind: 'escalate', reason: 'order_in_preparation' });

      expect(JSON.parse((await open()).cart)).toMatchObject({ items: [], changesOrder: false });
    });

    it('starts a new cart if the order that it changed is over', async () => {
      const order = await placeOrder();
      await close(await edit(add(id.fries)));
      await stopOrder(order, 'rejected');

      const session = await open(['Entonces otras papas']);

      expect(JSON.parse(session.cart)).toMatchObject({ items: [], changesOrder: false });
      expect(session.changes.cart).toBeNull();
      await close(session);
      await showSummary();
      await confirm();
      expect(await listOrders()).toMatchObject([
        { status: 'confirmed', total: 13_000 },
        { status: 'rejected' },
      ]);
    });

    it('cancelling the order leaves its change behind', async () => {
      const { code } = await placeOrder();
      const session = await edit(add(id.fries));

      expect(await run(session, 'cancelar_pedido', { orderCode: code })).toMatchObject({
        ok: true,
      });
      expect(session.changes.cart).toMatchObject({ items: [], editsOrderId: null });
      expect(await close(session)).toMatchObject({ outcome: 'applied' });

      expect(await listOrders()).toMatchObject([{ status: 'cancelled', total: 13_000 }]);
      expect(JSON.parse((await open()).cart)).toMatchObject({ items: [] });
    });
  });

  it('fails if a tool takes too long, for the turn to be repeated', async () => {
    class SlowCatalog extends PostgresCatalog {
      override async searchMenu(context: RestaurantContext, query: string): Promise<MenuSearch> {
        await context.tx.$queryRaw`SELECT pg_sleep(3)::text`;
        return super.searchMenu(context, query);
      }
    }
    tools = new RestaurantTools(
      db.database,
      new SlowCatalog(clock),
      carts,
      orders,
      decider,
      clock,
      logger,
    );
    const session = await open();

    await expect(session.run(toolCall('buscar_producto', { query: 'papas' }))).rejects.toThrow(
      'Una herramienta tardó más de lo permitido',
    );
  });
});
