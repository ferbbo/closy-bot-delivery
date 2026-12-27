import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { TurnChanges, TurnEnding } from '../../../src/modules/agent/agent.js';
import { NO_CHANGES } from '../../../src/modules/agent/fake-agent.js';
import type { TurnEffects } from '../../../src/modules/agent/turn-effects.js';
import type { Cart, Carts } from '../../../src/modules/cart/cart.js';
import type { CatalogData } from '../../../src/modules/catalog/fake-catalog.js';
import type { Order, Orders } from '../../../src/modules/orders/orders.js';
import type { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import type { TurnOrigin } from '../../../src/modules/outbox/outbox.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { type ExampleCatalog, exampleCatalog } from './example-catalog.js';
import type { ContractHarness } from './harness.js';
import { newTurn } from './orders-harness.js';

export interface TurnEffectsHarness extends ContractHarness {
  effects: TurnEffects;
  /** The ones the effects use. The restaurants admit every payment method. */
  carts: Carts;
  orders: Orders;
  outbox: FakeOutbox;
  loadCatalog: (restaurantId: string, data: CatalogData) => Promise<void>;
  setPrice: (restaurantId: string, productId: string, price: number) => Promise<void>;
  createStaffUser: (restaurantId: string) => Promise<string>;
  createConversation: (
    restaurantId: string,
  ) => Promise<{ conversationId: string; customerId: string }>;
}

const REPLY: TurnEnding = { kind: 'reply', text: 'Listo' };

/** What every implementation of `TurnEffects` must meet. */
export function describeTurnEffectsContract(
  name: string,
  create: () => Promise<TurnEffectsHarness>,
): void {
  describe(`contract of the effects of a turn: ${name}`, () => {
    let harness: TurnEffectsHarness;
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

    const run = <T>(work: (context: RestaurantContext) => Promise<T>) =>
      harness.inRestaurant(restaurantId, work);

    const apply = (
      ending: TurnEnding,
      changes: Partial<TurnChanges> = {},
      origin: TurnOrigin = newTurn(),
    ) =>
      run((context) =>
        harness.effects.apply(context, {
          conversationId,
          customerId,
          origin,
          ending,
          changes: { ...NO_CHANGES, ...changes },
        }),
      );

    const load = () => run((context) => harness.carts.load(context, conversationId));
    const orders = () => run((context) => harness.orders.listOfCustomer(context, customerId));
    const messages = () =>
      harness.outbox.messages.filter((message) => message.conversationId === conversationId);

    /** Fries for the center, 13.000 with the delivery, or as many burgers as it says. */
    const summarized = (burgers = 0): Promise<Cart> =>
      run(async (context) => {
        const { carts } = harness;
        const empty = await carts.load(context, conversationId);
        const filled = cartOf(
          await carts.change(context, empty, {
            action: 'add',
            productId: burgers > 0 ? id.burger : id.fries,
            quantity: Math.max(1, burgers),
            modifierIds: burgers > 0 ? [id.medium] : [],
            notes: '',
          }),
        );
        const delivered = cartOf(
          await carts.setDelivery(context, filled, {
            address: 'Calle 1 # 2-3',
            neighborhood: 'La Candelaria',
          }),
        );
        const payable = cartOf(await carts.setPaymentMethod(context, delivered, 'cash'));
        return cartOf(await carts.summarize(context, payable));
      });

    /** The cart of the turn after the customer read its summary. */
    const shown = async (burgers = 0): Promise<Cart> => {
      await apply(REPLY, { cart: await summarized(burgers) });
      return load();
    };

    const placed = async (): Promise<Order> => {
      await apply({ kind: 'confirm', cart: await shown() });
      const [order] = await orders();
      if (!order) {
        throw new Error('No se creó el pedido');
      }
      return order;
    };

    it('does nothing when nothing was prepared', async () => {
      expect(await apply(REPLY)).toEqual({ outcome: 'applied', answered: false, escalation: null });

      expect((await load()).items).toEqual([]);
      expect(messages()).toEqual([]);
    });

    it.each<[string, TurnEnding]>([
      ['a reply', REPLY],
      ['a person going on', { kind: 'escalate', reason: 'customer_request' }],
    ])('saves the cart when the turn ends with %s, and answers nothing', async (_name, ending) => {
      const cart = await summarized();

      expect(await apply(ending, { cart })).toEqual({
        outcome: 'applied',
        answered: false,
        escalation: null,
      });

      expect(await load()).toEqual({ ...cart, shownSummary: cart.newSummary, newSummary: null });
      expect(await orders()).toEqual([]);
      expect(messages()).toEqual([]);
    });

    it('D-16 places the confirmed cart, and the order answers the turn', async () => {
      const cart = await shown();
      const origin = newTurn();

      expect(await apply({ kind: 'confirm', cart }, {}, origin)).toEqual({
        outcome: 'applied',
        answered: true,
        escalation: null,
      });

      expect(await orders()).toMatchObject([
        { cartId: cart.id, customerId, status: 'confirmed', total: 13_000, takenBy: 'bot' },
      ]);
      expect(messages()).toMatchObject([{ origin }]);
      expect((await load()).items).toEqual([]);
    });

    it('asks for a person when the order it placed is too large', async () => {
      // 15 burgers are 330.000.
      const cart = await shown(15);

      expect(await apply({ kind: 'confirm', cart })).toEqual({
        outcome: 'applied',
        answered: true,
        escalation: 'large_order',
      });
      expect(await orders()).toMatchObject([{ status: 'pending_approval', hold: 'large_order' }]);
    });

    it('T-16 a cart that was already placed is outdated, and there is one order', async () => {
      const cart = await shown();
      await apply({ kind: 'confirm', cart });

      expect(await apply({ kind: 'confirm', cart })).toEqual({ outcome: 'outdated' });

      expect(await orders()).toHaveLength(1);
      expect(messages()).toHaveLength(1);
    });

    it('T-17 a price that changed after the review is outdated, and there is no order', async () => {
      const cart = await shown();
      await harness.setPrice(restaurantId, id.fries, 9_000);

      expect(await apply({ kind: 'confirm', cart })).toEqual({ outcome: 'outdated' });

      expect(await orders()).toEqual([]);
      expect(await load()).toEqual(cart);
    });

    it('F-07 cancels for the customer, and leaves the answer to the turn', async () => {
      const { id: cancelledOrderId } = await placed();

      expect(await apply(REPLY, { cancelledOrderId })).toEqual({
        outcome: 'applied',
        answered: false,
        escalation: null,
      });

      expect(await orders()).toMatchObject([
        { status: 'cancelled', lastTransition: { by: { kind: 'customer' } } },
      ]);
      expect(messages()).toHaveLength(1);
    });

    it('an order that the kitchen started after the tool looked is outdated', async () => {
      const { id: orderId } = await placed();
      const staffUserId = await harness.createStaffUser(restaurantId);
      await run((context) =>
        harness.orders.transition(context, {
          orderId,
          by: { kind: 'staff', staffUserId },
          to: 'preparing',
        }),
      );

      expect(await apply(REPLY, { cancelledOrderId: orderId })).toEqual({ outcome: 'outdated' });

      expect(await orders()).toMatchObject([{ status: 'preparing' }]);
    });

    it('T-29 does not cancel the order of another customer', async () => {
      const { id: cancelledOrderId } = await placed();
      const stranger = await harness.createConversation(restaurantId);

      const outcome = await run((context) =>
        harness.effects.apply(context, {
          ...stranger,
          origin: newTurn(),
          ending: REPLY,
          changes: { ...NO_CHANGES, cancelledOrderId },
        }),
      );

      expect(outcome).toEqual({ outcome: 'outdated' });
      expect(await orders()).toMatchObject([{ status: 'confirmed' }]);
    });
  });
}

function cartOf(result: { outcome: string } | { outcome: string; cart: Cart }): Cart {
  if (!('cart' in result)) {
    throw new Error(`El carrito no cambió: ${result.outcome}`);
  }
  return result.cart;
}
