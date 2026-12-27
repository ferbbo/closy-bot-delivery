import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { describeCartsContract } from '../../../test/support/contracts/carts-contract.js';
import { exampleCatalog } from '../../../test/support/contracts/example-catalog.js';
import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { contextWithoutDatabase } from '../../../test/support/restaurant-context.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { type CatalogData, FakeCatalog } from '../catalog/fake-catalog.js';
import { FakeOrders } from '../orders/fake-orders.js';
import type { ModifyOutcome, OrderModification } from '../orders/orders.js';
import { cartChangeSchema } from './cart.js';
import { FakeCarts } from './fake-carts.js';

describeCartsContract('FakeCarts', () => {
  const catalog = new FakeCatalog();
  const orders = new FakeOrders();
  const carts = new FakeCarts({ catalog, orders });
  const loaded = new Map<string, CatalogData>();
  return Promise.resolve({
    ...fakeHarness,
    carts,
    catalog,
    orders,
    loadCatalog: (restaurantId, data) => {
      loaded.set(restaurantId, data);
      catalog.load(restaurantId, data);
      return Promise.resolve();
    },
    setPrice: (restaurantId, productId, price) => {
      const data = loaded.get(restaurantId) ?? { products: [], zones: [], openingHours: [] };
      const products = data.products.map((product) =>
        product.id === productId ? { ...product, price } : product,
      );
      catalog.load(restaurantId, { ...data, products });
      return Promise.resolve();
    },
    configure: (restaurantId, settings) => {
      carts.configure(restaurantId, settings);
      return Promise.resolve();
    },
    createConversation: () =>
      Promise.resolve({ conversationId: randomUUID(), customerId: randomUUID() }),
  });
});

describe('FakeCarts', () => {
  it('keeps the cart open if the order is blocked between the review and the change', async () => {
    class OrdersOfAFastKitchen extends FakeOrders {
      override async modify(
        context: RestaurantContext,
        { orderId }: OrderModification,
      ): Promise<ModifyOutcome> {
        const order = await this.get(context, orderId);
        return order ? { outcome: 'blocked', reason: 'too_late', order } : { outcome: 'not_found' };
      }
    }
    const restaurantId = randomUUID();
    const conversationId = randomUUID();
    const customerId = randomUUID();
    const { id, data } = exampleCatalog();
    const catalog = new FakeCatalog();
    catalog.load(restaurantId, data);
    const orders = new OrdersOfAFastKitchen();
    const carts = new FakeCarts({ catalog, orders });
    const context = contextWithoutDatabase(restaurantId);
    const turn = { kind: 'turn', turnId: randomUUID(), tokens: 0 } as const;
    const { order } = await orders.create(context, {
      cartId: randomUUID(),
      conversationId,
      customerId,
      takenBy: { kind: 'bot', turn },
      content: {
        items: [
          {
            productId: id.fries,
            name: 'Papas a la francesa',
            unitPrice: 8_000,
            quantity: 1,
            modifiers: [],
            notes: '',
          },
        ],
        address: 'Calle 1 # 2-3',
        deliveryZoneId: id.downtown,
        deliveryFee: 5_000,
        paymentMethod: 'cash',
      },
    });
    const editing = await carts.editOrder(context, await carts.load(context, conversationId), {
      orderId: order.id,
      customerId,
    });
    const summarized =
      editing.outcome === 'editing' ? await carts.summarize(context, editing.cart) : editing;
    if (!('summary' in summarized)) {
      throw new Error(`No hay resumen: ${summarized.outcome}`);
    }
    await carts.save(context, summarized.cart);
    const cart = await carts.load(context, conversationId);

    expect(await carts.place(context, cart, { customerId, turn })).toEqual({
      outcome: 'order_blocked',
      reason: 'too_late',
    });
    expect(await carts.load(context, conversationId)).toEqual(cart);
  });
});

describe('cartChangeSchema', () => {
  const add = { action: 'add', productId: randomUUID(), quantity: 1 };

  it('completes what the model may leave out', () => {
    expect(cartChangeSchema.parse(add)).toEqual({ ...add, modifierIds: [], notes: '' });
  });

  it('drops a price: nobody can propose one', () => {
    expect(cartChangeSchema.parse({ ...add, price: 1_000, total: 1_000 })).not.toHaveProperty(
      'price',
    );
  });

  it.each([
    ['a quantity of zero', { quantity: 0 }],
    ['a negative quantity', { quantity: -2 }],
    ['half a dish', { quantity: 1.5 }],
    ['a name instead of an identifier', { productId: 'Hamburguesa' }],
    ['endless notes', { notes: 'a'.repeat(201) }],
  ])('refuses %s', (_name, changes) => {
    expect(cartChangeSchema.safeParse({ ...add, ...changes }).success).toBe(false);
  });
});
