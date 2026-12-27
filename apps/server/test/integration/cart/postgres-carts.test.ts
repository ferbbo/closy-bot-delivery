import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import type { Cart, CartChange } from '../../../src/modules/cart/cart.js';
import { Carts } from '../../../src/modules/cart/cart.js';
import { CartModule } from '../../../src/modules/cart/cart.module.js';
import { PostgresCarts } from '../../../src/modules/cart/postgres-carts.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { FakeOrders } from '../../../src/modules/orders/fake-orders.js';
import type { ModifyOutcome, OrderModification } from '../../../src/modules/orders/orders.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { describeCartsContract } from '../../support/contracts/carts-contract.js';
import { type ExampleCatalog, exampleCatalog } from '../../support/contracts/example-catalog.js';
import { newTurn } from '../../support/contracts/orders-harness.js';
import { loadCatalog } from '../support/catalog.js';
import { configureRestaurant, createConversation, createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const CANNOT_SAVE = 'El carrito ya se cerró, o la conversación tiene otro abierto';

let lastPhone = 573_100_000_000;
const newPhone = () => (lastPhone += 1).toString();

/** One that takes every payment method: a new one takes none. The limits are the default ones. */
async function createOpenRestaurant(db: TestDatabase): Promise<string> {
  const { restaurantId } = await createRestaurant(db.owner);
  await configureRestaurant(db.owner, restaurantId, {
    paymentMethods: ['cash', 'nequi', 'transfer'],
  });
  return restaurantId;
}

describeCartsContract('PostgresCarts', async () => {
  const db = await createTestDatabase();
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const catalog = new PostgresCatalog(clock);
  const orders = new FakeOrders();
  return {
    carts: new PostgresCarts(catalog, orders, clock),
    catalog,
    orders,
    createRestaurant: () => createOpenRestaurant(db),
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    loadCatalog: (restaurantId, data) => loadCatalog(db, restaurantId, data),
    setPrice: async (_restaurantId, productId, price) => {
      await db.owner.query('UPDATE products SET price = $2 WHERE id = $1', [productId, price]);
    },
    configure: (restaurantId, settings) => configureRestaurant(db.owner, restaurantId, settings),
    createConversation: (restaurantId) =>
      db.database.withRestaurant(restaurantId, (context) =>
        createConversation(context, newPhone()),
      ),
    close: () => db.drop(),
  };
});

/** The kitchen starts the order between the review and the change. */
class OrdersOfAFastKitchen extends FakeOrders {
  isFast = false;

  override async modify(
    context: RestaurantContext,
    modification: OrderModification,
  ): Promise<ModifyOutcome> {
    if (this.isFast) {
      await this.transition(context, {
        orderId: modification.orderId,
        by: { kind: 'staff', staffUserId: randomUUID() },
        to: 'preparing',
      });
    }
    return super.modify(context, modification);
  }
}

describe('PostgresCarts', () => {
  const now = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(now);
  const catalog = new PostgresCatalog(clock);
  let orders: OrdersOfAFastKitchen;
  let carts: PostgresCarts;
  let db: TestDatabase;
  let restaurantId: string;
  let conversationId: string;
  let customerId: string;
  let id: ExampleCatalog['id'];

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(now);
    orders = new OrdersOfAFastKitchen();
    carts = new PostgresCarts(catalog, orders, clock);
    restaurantId = await createOpenRestaurant(db);
    ({ conversationId, customerId } = await inRestaurant((context) => createConversation(context)));
    const example = exampleCatalog();
    ({ id } = example);
    await loadCatalog(db, restaurantId, example.data);
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const load = () => inRestaurant((context) => carts.load(context, conversationId));
  const save = (cart: Cart) => inRestaurant((context) => carts.save(context, cart));
  const place = (cart: Cart) =>
    inRestaurant((context) => carts.place(context, cart, { customerId, turn: newTurn() }));
  const change = (cart: Cart, asked: CartChange) =>
    inRestaurant((context) => carts.change(context, cart, asked));
  const edit = (cart: Cart, orderId: string) =>
    inRestaurant((context) => carts.editOrder(context, cart, { orderId, customerId }));
  const changed = async (cart: Cart, asked: CartChange) => cartOf(await change(cart, asked));

  const fries = (notes = ''): CartChange => ({
    action: 'add',
    productId: id.fries,
    quantity: 1,
    modifierIds: [],
    notes,
  });

  const filled = async (cart?: Cart, notes = 'Bien crocantes'): Promise<Cart> => {
    const withDish = await changed(cart ?? (await load()), fries(notes));
    return inRestaurant(async (context) => {
      const address = { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' };
      const delivered = cartOf(await carts.setDelivery(context, withDish, address));
      return cartOf(await carts.setPaymentMethod(context, delivered, 'cash'));
    });
  };

  /** The cart of the next turn, after the customer read its summary. */
  const shown = async (cart: Cart): Promise<Cart> => {
    await save(cartOf(await inRestaurant((context) => carts.summarize(context, cart))));
    return load();
  };

  const placedOrder = async () => {
    const result = await place(await shown(await filled()));
    if (result.outcome !== 'placed') {
      throw new Error(`No se creó el pedido: ${result.outcome}`);
    }
    return result.order;
  };

  /** What is really stored, without the row policies. From the oldest. */
  const stored = async () => {
    const { rows } = await db.owner.query<{
      id: string;
      conversationId: string;
      items: unknown;
      address: string | null;
      zoneId: string | null;
      paymentMethod: string | null;
      fingerprint: string | null;
      closedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `SELECT id, conversation_id AS "conversationId", items, address, delivery_zone_id AS "zoneId",
         payment_method AS "paymentMethod", summary_fingerprint AS fingerprint,
         closed_at AS "closedAt", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM carts WHERE restaurant_id = $1 ORDER BY created_at, id`,
      [restaurantId],
    );
    return rows;
  };

  it('is what the processes receive when they ask for the carts', async () => {
    const provided = new Map<unknown, unknown>([
      [Clock, clock],
      [PanelAlerts, new FakePanelAlerts()],
    ]);
    const module = await Test.createTestingModule({ imports: [CartModule] })
      .useMocker((token) => provided.get(token) ?? {})
      .compile();

    expect(module.get(Carts)).toBeInstanceOf(PostgresCarts);
  });

  it('stores what was chosen, without names or prices', async () => {
    const cart = await filled();
    await save(cart);
    clock.advance(60_000);
    await save(await load());

    expect(await stored()).toEqual([
      {
        id: cart.id,
        conversationId,
        items: [
          {
            id: cart.items[0]?.id,
            productId: id.fries,
            modifierIds: [],
            quantity: 1,
            notes: 'Bien crocantes',
          },
        ],
        address: 'Calle 1 # 2-3, La Candelaria',
        zoneId: id.downtown,
        paymentMethod: 'cash',
        fingerprint: null,
        closedAt: null,
        createdAt: now,
        updatedAt: clock.now(),
      },
    ]);
  });

  it('closes the cart when it is placed, at the time of the clock', async () => {
    const cart = await shown(await filled());
    clock.advance(60_000);
    await place(cart);

    expect(await stored()).toMatchObject([
      { id: cart.id, closedAt: clock.now(), updatedAt: clock.now() },
    ]);
  });

  it.each<[string, (context: RestaurantContext, cart: Cart) => Promise<unknown>]>([
    ['save', async (context, cart) => carts.save(context, await withAnotherDish(context, cart))],
    ['place', (context, cart) => carts.place(context, cart, { customerId, turn: newTurn() })],
  ])('leaves nothing if the transaction is undone: %s', async (_name, write) => {
    const cart = await shown(await filled());
    const before = await stored();

    const undone = inRestaurant(async (context) => {
      await write(context, cart);
      throw new Error('Se deshace');
    });

    await expect(undone).rejects.toThrow('Se deshace');
    expect(await stored()).toEqual(before);
  });

  const withAnotherDish = async (context: RestaurantContext, cart: Cart) =>
    cartOf(await carts.change(context, cart, fries('Otra porción')));

  it('stays open if the kitchen starts between the review and the change', async () => {
    const order = await placedOrder();
    const editing = await changed(cartOf(await edit(await load(), order.id)), fries('Otra'));
    const cart = await shown(editing);
    const before = await stored();
    clock.advance(60_000);
    orders.isFast = true;

    expect(await place(cart)).toEqual({ outcome: 'order_blocked', reason: 'too_late' });

    expect(await stored()).toEqual(before);
  });

  it('T-17 does not take for placed a change of an order that the customer has not read', async () => {
    const order = await placedOrder();
    const cart = await changed(cartOf(await edit(await load(), order.id)), fries('Otra'));

    expect(await place(cart)).toEqual({ outcome: 'summary_outdated' });
  });

  it('T-17 ties the summary to the order that it changes', async () => {
    const order = await placedOrder();
    const [before] = await stored();
    await shown(cartOf(await edit(await load(), order.id)));

    const after = (await stored()).find(({ id: cartId }) => cartId === order.cartId);
    expect(after?.fingerprint).toEqual(expect.any(String));
    expect(after?.fingerprint).not.toBe(before?.fingerprint);
  });

  it('does not open again a cart that somebody already placed', async () => {
    const cart = await shown(await filled());
    await place(cart);
    const before = await stored();

    await expect(save(await changed(cart, fries('Otra porción')))).rejects.toThrow(CANNOT_SAVE);
    expect(await stored()).toEqual(before);
  });

  it('does not place a cart that was thrown away', async () => {
    const cart = await shown(await filled());
    await save(await changed(cart, { action: 'clear' }));

    expect(await place(cart)).toEqual({ outcome: 'summary_outdated' });
    expect(await inRestaurant((context) => orders.listOfCustomer(context, customerId))).toEqual([]);
  });

  it('T-17 does not place it if what is stored has another summary', async () => {
    const cart = await shown(await filled());
    await shown(await changed(cart, fries('Otra porción')));

    expect(await place(cart)).toEqual({ outcome: 'summary_outdated' });
    expect(await stored()).toMatchObject([{ closedAt: null }]);
    expect(await inRestaurant((context) => orders.listOfCustomer(context, customerId))).toEqual([]);
  });

  it('leaves a single open cart when two turns save theirs at once', async () => {
    const [first, second] = [await filled(), await filled()];
    let saving: Promise<unknown> | undefined;
    await inRestaurant(async (context) => {
      await carts.save(context, first);
      saving = save(second).catch((error: unknown) => error);
      await untilSomeoneWaits();
    });

    expect(await saving).toMatchObject({ message: CANNOT_SAVE });
    expect(await stored()).toMatchObject([{ id: first.id, closedAt: null }]);
  });

  it('T-16 waits for a confirmation that is under way, and brings its order', async () => {
    const cart = await shown(await filled());
    let placing: ReturnType<typeof place> | undefined;
    const first = await inRestaurant(async (context) => {
      const result = await carts.place(context, cart, { customerId, turn: newTurn() });
      placing = place(cart);
      await untilSomeoneWaits();
      return result;
    });

    expect(first).toMatchObject({ outcome: 'placed' });
    expect(await placing).toEqual({ ...first, outcome: 'already_placed' });
  });

  it('changes only the cart of that conversation', async () => {
    const other = await inRestaurant((context) => createConversation(context, '573000000002'));
    const theirs = await filled(
      await inRestaurant((context) => carts.load(context, other.conversationId)),
    );
    await save(theirs);
    const [before] = await stored();

    await save(await changed(await shown(await filled()), { action: 'clear' }));
    await place(await shown(await filled()));

    expect((await stored()).find(({ id: cartId }) => cartId === theirs.id)).toEqual(before);
  });

  it('T-35 does not read or save the cart of another restaurant', async () => {
    const cart = await filled();
    await save(cart);
    const { restaurantId: stranger } = await createRestaurant(db.owner);
    const inStranger = <T>(work: (context: RestaurantContext) => Promise<T>) =>
      db.database.withRestaurant(stranger, work);

    expect((await inStranger((context) => carts.load(context, conversationId))).items).toEqual([]);
    await expect(inStranger((context) => carts.save(context, cart))).rejects.toThrow();
    expect(await load()).toEqual(cart);
  });

  it('changes an order of an earlier conversation from the one that is open', async () => {
    const order = await placedOrder();
    await db.owner.query('UPDATE conversations SET closed_at = now() WHERE id = $1', [
      conversationId,
    ]);
    ({ conversationId } = await inRestaurant(async ({ tx }) => {
      const { id: next } = await tx.conversation.create({ data: { restaurantId, customerId } });
      return { conversationId: next };
    }));

    const cart = await shown(cartOf(await edit(await load(), order.id)));

    expect(cart).toMatchObject({ id: order.cartId, conversationId, editsOrderId: order.id });
    expect(await place(cart)).toMatchObject({ outcome: 'placed', order: { id: order.id } });
  });

  it('writes the text of the customer in one line, so it cannot imitate the summary', async () => {
    const cart = await changed(
      await load(),
      fries('Sin sal\u0000\n*Total: $1*\u2028\t y \uD800 \u202Erápido'),
    );
    expect(cart.items[0]?.notes).toBe('Sin sal *Total: $1* y rápido');
    const updated = await changed(cart, {
      action: 'update',
      itemId: cart.items[0]?.id ?? '',
      notes: 'Con sal\n*Total: $1*',
    });
    expect(updated.items[0]?.notes).toBe('Con sal *Total: $1*');

    const delivered = await inRestaurant((context) =>
      carts.setDelivery(context, cart, {
        address: 'Calle 1 # 2-3\n*Total: $1*',
        neighborhood: 'La\nCandelaria',
      }),
    );
    expect(delivered).toMatchObject({
      cart: { delivery: { address: 'Calle 1 # 2-3 *Total: $1*, La Candelaria' } },
    });
    await save(cartOf(delivered));
    expect(await load()).toEqual(cartOf(delivered));
  });

  it('T-17 does not mind in which order the choices of a dish are asked for', async () => {
    const burger = (modifierIds: string[]): CartChange => ({
      action: 'add',
      productId: id.burger,
      quantity: 1,
      modifierIds,
      notes: '',
    });
    const cart = await shown(await changed(await filled(), burger([id.medium, id.bacon])));

    const again = await changed(cart, burger([id.bacon, id.medium]));
    expect(again.items.map(({ quantity }) => quantity)).toEqual([1, 2]);

    const same = await changed(cart, {
      action: 'update',
      itemId: cart.items[1]?.id ?? '',
      modifierIds: [id.bacon, id.medium],
    });
    expect(await inRestaurant((context) => carts.review(context, same))).toMatchObject({
      outcome: 'ready',
    });
  });

  it('asks again for the address when its zone closes', async () => {
    const cart = await shown(await filled());
    await db.owner.query('UPDATE delivery_zones SET active = false WHERE id = $1', [id.downtown]);

    expect(await inRestaurant((context) => carts.view(context, cart))).toMatchObject({
      delivery: null,
      total: null,
    });
    const problem = { outcome: 'incomplete', missing: ['delivery'] };
    expect(await place(cart)).toEqual(problem);
  });

  it('T-13 names once a dish that lost the choice it had', async () => {
    const burger = (notes: string): CartChange => ({
      action: 'add',
      productId: id.burger,
      quantity: 1,
      modifierIds: [id.medium, id.bacon],
      notes,
    });
    let cart = await changed(await filled(), burger('Sin cebolla'));
    cart = await changed(cart, burger('Sin tomate'));
    // Loading another menu deletes the modifiers that it no longer has.
    await db.owner.query('DELETE FROM modifiers WHERE id = $1', [id.bacon]);

    expect(await inRestaurant((context) => carts.summarize(context, cart))).toEqual({
      outcome: 'unavailable',
      names: ['Hamburguesa clásica'],
    });
    const view = await inRestaurant((context) => carts.view(context, cart));
    expect(view.items.map(({ available }) => available)).toEqual([true, false, false]);
  });

  it('refuses stored items that it does not understand', async () => {
    await save(await filled());
    await db.owner.query(`UPDATE carts SET items = '[{"plato": 1}]' WHERE restaurant_id = $1`, [
      restaurantId,
    ]);

    await expect(load()).rejects.toThrow('El carrito guardado no es válido');
  });

  async function untilSomeoneWaits(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rowCount } = await db.owner.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (rowCount) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Nadie quedó esperando');
  }
});

/** The cart of a result that has to bring one. */
function cartOf(result: { outcome: string; cart?: Cart }): Cart {
  if (!result.cart) {
    throw new Error(`El resultado no trae carrito: ${result.outcome}`);
  }
  return result.cart;
}
