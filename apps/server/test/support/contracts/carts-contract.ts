import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Cart, CartChange, Carts } from '../../../src/modules/cart/cart.js';
import type { Catalog, DeliveryAddress } from '../../../src/modules/catalog/catalog.js';
import type { CatalogData } from '../../../src/modules/catalog/fake-catalog.js';
import type { FakeOrders } from '../../../src/modules/orders/fake-orders.js';
import type { Order } from '../../../src/modules/orders/orders.js';
import { MESSAGE_TEXT_LIMIT } from '../../../src/platform/config/limits.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import type { PaymentMethod } from '../../../src/platform/database/generated/enums.js';
import { type ExampleCatalog, exampleCatalog } from './example-catalog.js';
import type { ContractHarness } from './harness.js';
import { newTurn } from './orders-harness.js';

export interface CartsHarness extends ContractHarness {
  carts: Carts;
  /** The ones the carts use. */
  catalog: Catalog;
  orders: FakeOrders;
  /** Stores this catalog as it is, with its identifiers, in a restaurant that has none. */
  loadCatalog: (restaurantId: string, data: CatalogData) => Promise<void>;
  setPrice: (restaurantId: string, productId: string, price: number) => Promise<void>;
  /** By default: every payment method, 20 of each item and 50 in total. */
  configure: (
    restaurantId: string,
    settings: {
      paymentMethods?: PaymentMethod[];
      maxQuantityPerItem?: number;
      maxItemsPerOrder?: number;
    },
  ) => Promise<void>;
  createConversation: (
    restaurantId: string,
  ) => Promise<{ conversationId: string; customerId: string }>;
}

/** Bacon burger, 26.000, twice; fries, 8.000; and delivery to the center, 5.000. */
const FULL_TOTAL = 65_000;
const CENTER: DeliveryAddress = { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' };

/** What every implementation of `Carts` must meet. */
export function describeCartsContract(name: string, create: () => Promise<CartsHarness>): void {
  describe(`contract of the carts: ${name}`, () => {
    let harness: CartsHarness;
    let restaurantId: string;
    let conversationId: string;
    let customerId: string;
    let id: ExampleCatalog['id'];

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      ({ conversationId, customerId } = await harness.createConversation(restaurantId));
      const example = exampleCatalog();
      ({ id } = example);
      await harness.loadCatalog(restaurantId, example.data);
    });

    const run = <T>(work: (context: RestaurantContext, carts: Carts) => Promise<T>) =>
      harness.inRestaurant(restaurantId, (context) => work(context, harness.carts));

    const load = () => run((context, carts) => carts.load(context, conversationId));
    const save = (cart: Cart) => run((context, carts) => carts.save(context, cart));
    const view = (cart: Cart) => run((context, carts) => carts.view(context, cart));
    const change = (cart: Cart, asked: CartChange) =>
      run((context, carts) => carts.change(context, cart, asked));
    const deliverTo = (cart: Cart, address: DeliveryAddress) =>
      run((context, carts) => carts.setDelivery(context, cart, address));
    const payWith = (cart: Cart, method: PaymentMethod) =>
      run((context, carts) => carts.setPaymentMethod(context, cart, method));
    const summarize = (cart: Cart) => run((context, carts) => carts.summarize(context, cart));
    const review = (cart: Cart) => run((context, carts) => carts.review(context, cart));
    const place = (cart: Cart, turn = newTurn()) =>
      run((context, carts) => carts.place(context, cart, { customerId, turn }));
    const edit = (cart: Cart, order: { orderId: string; customerId: string }) =>
      run((context, carts) => carts.editOrder(context, cart, order));
    const setAvailable = (productId: string, available: boolean) =>
      run((context) => harness.catalog.setProductAvailability(context, productId, available));
    const orders = () => run((context) => harness.orders.listOfCustomer(context, customerId));

    const burger = (
      changes: Partial<Extract<CartChange, { action: 'add' }>> = {},
    ): Extract<CartChange, { action: 'add' }> => ({
      action: 'add',
      productId: id.burger,
      quantity: 1,
      modifierIds: [id.medium],
      notes: '',
      ...changes,
    });
    const fries = (quantity = 1): CartChange => ({
      action: 'add',
      productId: id.fries,
      quantity,
      modifierIds: [],
      notes: '',
    });

    const changed = async (cart: Cart, asked: CartChange): Promise<Cart> => {
      const result = await change(cart, asked);
      return cartOf(result);
    };

    /** Everything an order needs, in a turn that has not closed. */
    const filled = async (): Promise<Cart> => {
      let cart = await load();
      cart = await changed(
        cart,
        burger({ quantity: 2, modifierIds: [id.medium, id.bacon], notes: 'Sin cebolla' }),
      );
      cart = await changed(cart, fries());
      cart = cartOf(await deliverTo(cart, CENTER));
      return cartOf(await payWith(cart, 'cash'));
    };

    /** The cart of the next turn, after the customer read the summary of this one. */
    const shown = async (cart: Cart): Promise<Cart> => {
      await save(cartOf(await summarize(cart)));
      return load();
    };

    const placed = async (cart: Cart): Promise<Order> => {
      const result = await place(cart);
      if (result.outcome !== 'placed') {
        throw new Error(`No se creó el pedido: ${result.outcome}`);
      }
      return result.order;
    };

    describe('load and save', () => {
      it('starts empty, without storing anything', async () => {
        const cart = await load();

        expect(cart).toMatchObject({
          conversationId,
          items: [],
          delivery: null,
          paymentMethod: null,
          editsOrderId: null,
          shownSummary: null,
          newSummary: null,
        });
        expect(await review(cart)).toEqual({ outcome: 'empty' });
      });

      it('F-02 keeps the cart between turns', async () => {
        const cart = await filled();
        await save(cart);

        expect(await load()).toEqual(cart);
      });

      it('writes nothing until the turn closes', async () => {
        await filled();

        expect((await load()).items).toEqual([]);
      });

      it('T-35 does not share the cart with another conversation', async () => {
        await save(await filled());
        const other = await harness.createConversation(restaurantId);

        const cart = await run((context, carts) => carts.load(context, other.conversationId));

        expect(cart.items).toEqual([]);
      });
    });

    describe('change', () => {
      it('shows names, choices and what everything costs', async () => {
        const cart = await filled();

        expect(await view(cart)).toEqual({
          items: [
            {
              itemId: cart.items[0]?.id,
              name: 'Hamburguesa clásica',
              quantity: 2,
              modifiers: ['Término medio', 'Tocineta'],
              notes: 'Sin cebolla',
              total: 52_000,
              available: true,
            },
            {
              itemId: cart.items[1]?.id,
              name: 'Papas a la francesa',
              quantity: 1,
              modifiers: [],
              notes: '',
              total: 8_000,
              available: true,
            },
          ],
          subtotal: 60_000,
          delivery: {
            address: expect.stringContaining('Calle 1 # 2-3'),
            zoneName: 'Centro',
            fee: 5_000,
          },
          paymentMethod: 'cash',
          total: FULL_TOTAL,
        });
      });

      it('does not change the cart it receives', async () => {
        const cart = await load();
        await changed(cart, fries());

        expect(cart.items).toEqual([]);
      });

      it('adds up the same dish with the same choices, and only that', async () => {
        let cart = await changed(await load(), burger());
        cart = await changed(cart, burger({ quantity: 2 }));
        expect(cart.items).toMatchObject([{ quantity: 3 }]);

        cart = await changed(cart, burger({ modifierIds: [id.wellDone] }));
        cart = await changed(cart, burger({ notes: 'Sin tomate' }));
        expect(cart.items.map(({ quantity }) => quantity)).toEqual([3, 1, 1]);
      });

      it('updates only what the change says, and removes one item', async () => {
        const cart = await filled();
        const itemId = cart.items[0]?.id ?? '';

        const updated = await changed(cart, { action: 'update', itemId, notes: 'Sin tomate' });
        expect(updated.items[0]).toEqual({ ...cart.items[0], notes: 'Sin tomate' });

        const removed = await changed(cart, { action: 'remove', itemId });
        expect(removed.items).toEqual(cart.items.slice(1));
      });

      it.each<['update' | 'remove']>([['update'], ['remove']])(
        'does not %s an item that is not there',
        async (action) => {
          expect(await change(await filled(), { action, itemId: randomUUID() })).toEqual({
            outcome: 'item_not_found',
          });
        },
      );

      it('starts another cart when it is cleared', async () => {
        const cart = await filled();
        await save(cart);
        const cleared = await changed(await load(), { action: 'clear' });
        expect(cleared).toMatchObject({ items: [], delivery: null, paymentMethod: null });
        await save(cleared);

        expect((await load()).items).toEqual([]);
      });

      it('T-13 does not add what is sold out, from the next change', async () => {
        expect(
          await change(await load(), {
            action: 'add',
            productId: id.soda,
            quantity: 1,
            modifierIds: [],
            notes: '',
          }),
        ).toEqual({ outcome: 'sold_out', names: ['Gaseosa'] });

        await run((context) => harness.catalog.setModifierAvailability(context, id.bacon, false));
        expect(await change(await load(), burger({ modifierIds: [id.medium, id.bacon] }))).toEqual({
          outcome: 'sold_out',
          names: ['Tocineta'],
        });
      });

      it('does not take a product that this restaurant does not have', async () => {
        expect(await change(await load(), burger({ productId: randomUUID() }))).toEqual({
          outcome: 'product_not_found',
        });
      });

      it('takes only what each group admits', async () => {
        const cart = await load();

        expect(await change(cart, burger({ modifierIds: [] }))).toEqual({
          outcome: 'invalid_choices',
          group: 'Término',
          min: 1,
          max: 1,
        });
        expect(await change(cart, burger({ modifierIds: [id.medium, id.wellDone] }))).toMatchObject(
          { outcome: 'invalid_choices', group: 'Término' },
        );
        for (const modifierIds of [
          [id.medium, randomUUID()],
          [id.medium, id.bacon, id.bacon],
        ]) {
          expect(await change(cart, burger({ modifierIds }))).toEqual({
            outcome: 'invalid_modifiers',
          });
        }
      });

      it('has a limit for each item and another for the order', async () => {
        await harness.configure(restaurantId, { maxQuantityPerItem: 3, maxItemsPerOrder: 5 });
        const cart = await changed(await load(), burger({ quantity: 3 }));
        const itemId = cart.items[0]?.id ?? '';

        const tooMany = { outcome: 'too_many_of_item', max: 3 };
        expect(await change(cart, burger())).toEqual(tooMany);
        expect(await change(cart, { action: 'update', itemId, quantity: 4 })).toEqual(tooMany);
        expect(await change(cart, fries(3))).toEqual({ outcome: 'too_many_in_order', max: 5 });
        expect((await changed(cart, fries(2))).items).toHaveLength(2);
      });
    });

    describe('delivery and payment', () => {
      it('F-03 charges the fee of the zone', async () => {
        expect(await deliverTo(await load(), CENTER)).toMatchObject({
          outcome: 'covered',
          zoneName: 'Centro',
          fee: 5_000,
          cart: { delivery: { zoneId: id.downtown } },
        });
      });

      it('T-14 forgets the address it had when the new one is not covered or not clear', async () => {
        const cart = await shown(await filled());

        for (const { neighborhood, outcome } of [
          { neighborhood: 'Usaquén', outcome: 'out_of_coverage' },
          { neighborhood: null, outcome: 'needs_neighborhood' },
        ]) {
          const result = await deliverTo(cart, { address: 'Calle 200 # 1-2', neighborhood });

          expect(result).toMatchObject({ outcome, cart: { delivery: null } });
          expect(await review(result.cart)).toEqual({
            outcome: 'incomplete',
            missing: ['delivery'],
          });
          expect(await place(result.cart)).toMatchObject({ outcome: 'incomplete' });
        }
        expect(await orders()).toEqual([]);
      });

      it('F-05 takes only the methods that the restaurant accepts', async () => {
        await harness.configure(restaurantId, { paymentMethods: ['cash', 'nequi'] });
        const cart = await load();

        expect(await payWith(cart, 'nequi')).toMatchObject({
          outcome: 'accepted',
          cart: { paymentMethod: 'nequi' },
        });
        expect(await payWith(cart, 'transfer')).toEqual({
          outcome: 'not_accepted',
          accepted: ['cash', 'nequi'],
        });
      });
    });

    describe('summarize', () => {
      it('F-04 shows every item, the delivery and the total, all calculated by code', async () => {
        const result = await summarize(await filled());

        expect(result).toMatchObject({
          outcome: 'ready',
          summary: {
            subtotal: 60_000,
            total: FULL_TOTAL,
            content: {
              items: [
                {
                  productId: id.burger,
                  name: 'Hamburguesa clásica',
                  unitPrice: 22_000,
                  quantity: 2,
                  modifiers: [
                    { modifierId: id.medium, name: 'Término medio', additionalPrice: 0 },
                    { modifierId: id.bacon, name: 'Tocineta', additionalPrice: 4_000 },
                  ],
                  notes: 'Sin cebolla',
                },
                { productId: id.fries, unitPrice: 8_000, quantity: 1, modifiers: [], notes: '' },
              ],
              deliveryZoneId: id.downtown,
              deliveryFee: 5_000,
              paymentMethod: 'cash',
            },
          },
        });
        const text = result.outcome === 'ready' ? result.summary.text : '';
        for (const part of [
          'Hamburguesa clásica',
          'Tocineta',
          'Sin cebolla',
          'Papas a la francesa',
          'Calle 1 # 2-3',
          '$5.000',
          '$65.000',
        ]) {
          expect(text).toContain(part);
        }
      });

      it('says what is missing', async () => {
        const cart = await load();
        expect(await summarize(cart)).toEqual({ outcome: 'empty' });
        expect(await summarize(await changed(cart, fries()))).toEqual({
          outcome: 'incomplete',
          missing: ['delivery', 'payment_method'],
        });
      });

      it('asks again for a payment method that is no longer accepted', async () => {
        const cart = await filled();
        await harness.configure(restaurantId, { paymentMethods: ['nequi'] });

        expect(await summarize(cart)).toEqual({
          outcome: 'incomplete',
          missing: ['payment_method'],
        });
      });

      it('T-13 names what was sold out after it was added', async () => {
        const cart = await filled();
        await setAvailable(id.fries, false);

        expect(await summarize(cart)).toEqual({
          outcome: 'unavailable',
          names: ['Papas a la francesa'],
        });
        expect((await view(cart)).items.map(({ available }) => available)).toEqual([true, false]);
      });

      it('fits in a message with everything the limits admit', async () => {
        await harness.configure(restaurantId, { maxItemsPerOrder: 50 });
        let cart = await filled();
        for (let extra = 0; extra < 47; extra += 1) {
          const notes = `${extra.toString()} `.padEnd(200, 'muy asada ').trim();
          cart = await changed(cart, burger({ modifierIds: [id.medium, id.bacon], notes }));
        }

        const result = await summarize(cart);

        const text = result.outcome === 'ready' ? result.summary.text : '';
        expect(text).toContain('Total');
        expect(text.length).toBeLessThanOrEqual(MESSAGE_TEXT_LIMIT);
      });
    });

    describe('review and place', () => {
      it('F-04 creates the order that the customer read, and closes the cart', async () => {
        const cart = await shown(await filled());
        const reviewed = await review(cart);
        expect(reviewed).toMatchObject({ outcome: 'ready', summary: { total: FULL_TOTAL } });
        const turn = newTurn();

        const result = await place(cart, turn);

        const [order] = await orders();
        expect(result).toEqual({ outcome: 'placed', order });
        expect(order).toMatchObject({
          cartId: cart.id,
          conversationId,
          customerId,
          takenBy: 'bot',
          status: 'confirmed',
          ...(reviewed.outcome === 'ready' ? reviewed.summary.content : {}),
          total: FULL_TOTAL,
        });
        const next = await load();
        expect(next.items).toEqual([]);
        expect(next.id).not.toBe(cart.id);
      });

      it('T-16 a cart is placed once, also in parallel', async () => {
        const cart = await shown(await filled());

        const both = await Promise.all([place(cart), place(cart)]);

        expect(both.map(({ outcome }) => outcome).sort()).toEqual(['already_placed', 'placed']);
        expect(await place(cart)).toEqual({
          outcome: 'already_placed',
          order: (await orders())[0],
        });
        expect(await orders()).toHaveLength(1);
      });

      it('F-04 does not place what the customer has not read, not even summarized in this turn', async () => {
        const cart = await filled();
        const summarized = cartOf(await summarize(cart));

        for (const unread of [cart, summarized]) {
          expect(await review(unread)).toEqual({ outcome: 'summary_outdated' });
          expect(await place(unread)).toEqual({ outcome: 'summary_outdated' });
        }
        await save(cart);
        expect(await review(await load())).toEqual({ outcome: 'summary_outdated' });
        expect(await orders()).toEqual([]);
      });

      it.each<[string, (cart: Cart) => Promise<Cart>]>([
        ['another dish', (cart) => changed(cart, fries())],
        [
          'other notes',
          (cart) => changed(cart, { action: 'update', itemId: cart.items[0]?.id ?? '', notes: '' }),
        ],
        [
          'another address',
          async (cart) => cartOf(await deliverTo(cart, { ...CENTER, address: 'Calle 9 # 9-9' })),
        ],
        ['another payment method', async (cart) => cartOf(await payWith(cart, 'nequi'))],
      ])('T-17 does not place it with %s than the summary', async (_name, alter) => {
        const cart = await alter(await shown(await filled()));

        expect(await review(cart)).toEqual({ outcome: 'summary_outdated' });
        expect(await place(cart)).toEqual({ outcome: 'summary_outdated' });
        expect(await orders()).toEqual([]);

        // It takes a new summary, read in another turn.
        expect(await review(await shown(cart))).toMatchObject({ outcome: 'ready' });
      });

      it('T-17 does not place it at another price than the summary', async () => {
        const cart = await shown(await filled());
        await harness.setPrice(restaurantId, id.fries, 9_000);

        expect(await review(cart)).toEqual({ outcome: 'summary_outdated' });
        expect(await place(cart)).toEqual({ outcome: 'summary_outdated' });
        expect(await review(await shown(cart))).toMatchObject({
          outcome: 'ready',
          summary: { total: FULL_TOTAL + 1_000 },
        });
      });

      it('T-17 keeps the confirmation of a summary that is still true', async () => {
        const cart = await shown(await filled());
        await save(cart);

        expect(await review(await load())).toMatchObject({ outcome: 'ready' });
      });

      it('T-13 does not place what was sold out after the summary', async () => {
        const cart = await shown(await filled());
        await setAvailable(id.burger, false);

        const problem = { outcome: 'unavailable', names: ['Hamburguesa clásica'] };
        expect(await review(cart)).toEqual(problem);
        expect(await place(cart)).toEqual(problem);
        expect(await orders()).toEqual([]);
      });
    });

    describe('editOrder', () => {
      let order: Order;

      beforeEach(async () => {
        order = await placed(await shown(await filled()));
      });

      const editing = async () =>
        cartOf(await edit(await load(), { orderId: order.id, customerId }));

      it('F-23 brings back what the order has, still to be read again', async () => {
        const cart = await editing();

        expect(cart).toMatchObject({
          id: order.cartId,
          editsOrderId: order.id,
          items: [
            { productId: id.burger, quantity: 2, modifierIds: [id.medium, id.bacon] },
            { productId: id.fries, quantity: 1 },
          ],
          delivery: { address: order.address, zoneId: id.downtown },
          paymentMethod: 'cash',
        });
        expect(await review(cart)).toEqual({ outcome: 'summary_outdated' });
        await save(cart);
        expect(await load()).toEqual(cart);
      });

      it('F-23 changes the same order when the customer confirms the new total', async () => {
        const cart = await shown(await changed(await editing(), fries(2)));
        const reviewed = await review(cart);
        expect(reviewed).toMatchObject({ outcome: 'ready', summary: { total: 81_000 } });

        expect(await place(cart)).toMatchObject({
          outcome: 'placed',
          order: { id: order.id, code: order.code, total: 81_000 },
        });

        expect(await orders()).toHaveLength(1);
        expect((await load()).items).toEqual([]);
        expect(await place(cart)).toMatchObject({ outcome: 'already_placed' });
      });

      it('leaves the order as it was if the customer gives up', async () => {
        await save(await changed(await editing(), fries(2)));
        await save(await changed(await load(), { action: 'clear' }));

        expect(await load()).toMatchObject({ items: [], editsOrderId: null });
        expect(await orders()).toEqual([order]);
      });

      it('continues the change that is already open', async () => {
        const cart = await changed(await editing(), fries(2));

        expect(await edit(cart, { orderId: order.id, customerId })).toEqual({
          outcome: 'editing',
          cart,
        });
      });

      it('does not throw away another order that is being put together', async () => {
        const cart = await changed(await load(), fries());

        expect(await edit(cart, { orderId: order.id, customerId })).toEqual({
          outcome: 'cart_in_use',
        });
      });

      it('T-29 does not find the order of another customer', async () => {
        const other = await harness.createConversation(restaurantId);

        for (const request of [
          { orderId: order.id, customerId: other.customerId },
          { orderId: randomUUID(), customerId },
        ]) {
          expect(await edit(await load(), request)).toEqual({ outcome: 'not_found' });
        }
      });

      it('T-22 is over when the kitchen starts, before or during the change', async () => {
        const cart = await shown(await changed(await editing(), fries(2)));
        await run((context) =>
          harness.orders.transition(context, {
            orderId: order.id,
            by: { kind: 'staff', staffUserId: randomUUID() },
            to: 'preparing',
          }),
        );

        const blocked = { outcome: 'order_blocked', reason: 'too_late' };
        expect(await review(cart)).toEqual(blocked);
        expect(await place(cart)).toEqual(blocked);
        const cleared = await changed(cart, { action: 'clear' });
        expect(await edit(cleared, { orderId: order.id, customerId })).toEqual(blocked);
        expect(await orders()).toMatchObject([{ total: FULL_TOTAL }]);
      });

      it('does not offer a total that needs approval', async () => {
        harness.orders.configure(restaurantId, { approvalThreshold: 80_999 });

        expect(await summarize(await changed(await editing(), fries(2)))).toEqual({
          outcome: 'order_blocked',
          reason: 'over_limit',
        });
      });
    });
  });
}

/** The cart of a result that has to bring one. */
function cartOf(result: { outcome: string; cart?: Cart }): Cart {
  if (!result.cart) {
    throw new Error(`El resultado no trae carrito: ${result.outcome}`);
  }
  return result.cart;
}
