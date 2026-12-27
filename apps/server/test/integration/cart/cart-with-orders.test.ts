import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Cart } from '../../../src/modules/cart/cart.js';
import { PostgresCarts } from '../../../src/modules/cart/postgres-carts.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { PanelDestination } from '../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../src/modules/kitchen/postgres-kitchen.js';
import { PostgresOrders } from '../../../src/modules/orders/postgres-orders.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { type ExampleCatalog, exampleCatalog } from '../../support/contracts/example-catalog.js';
import { newTurn } from '../../support/contracts/orders-harness.js';
import { recordingLogger } from '../../support/recording-logger.js';
import { loadCatalog } from '../support/catalog.js';
import { configureRestaurant, createConversation, createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

/** Nothing here is fake but the clock and the alerts: each module was tested without the others. */
describe('the cart with the real orders, kitchen and outbox', () => {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const alerts = new FakePanelAlerts();
  const orders = new PostgresOrders(
    new PostgresKitchen(new PanelDestination(alerts), clock),
    new PostgresOutbox(alerts, clock),
    alerts,
    clock,
    recordingLogger().logger,
  );
  const carts = new PostgresCarts(new PostgresCatalog(clock), orders, clock);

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
    ({ restaurantId } = await createRestaurant(db.owner));
    await configureRestaurant(db.owner, restaurantId, { paymentMethods: ['cash'] });
    ({ conversationId, customerId } = await inRestaurant((context) => createConversation(context)));
    const example = exampleCatalog();
    ({ id } = example);
    await loadCatalog(db, restaurantId, example.data);
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const load = () => inRestaurant((context) => carts.load(context, conversationId));
  const place = (context: RestaurantContext, cart: Cart) =>
    carts.place(context, cart, { customerId, turn: newTurn() });

  /** Saved with a summary that the customer already read. */
  const shown = async (): Promise<Cart> => {
    await inRestaurant(async (context) => {
      const empty = await carts.load(context, conversationId);
      const filled = cartOf(
        await carts.change(context, empty, {
          action: 'add',
          productId: id.fries,
          quantity: 1,
          modifierIds: [],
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
      await carts.save(context, cartOf(await carts.summarize(context, payable)));
    });
    return load();
  };

  /** What is really stored, without the row policies. */
  const stored = async () => {
    const { rows } = await db.owner.query<Record<string, number>>(
      `SELECT
         (SELECT count(*)::int FROM orders WHERE conversation_id = $1) AS orders,
         (SELECT count(*)::int FROM order_events e JOIN orders o ON o.id = e.order_id
           WHERE o.conversation_id = $1) AS events,
         (SELECT count(*)::int FROM kitchen_tickets t JOIN orders o ON o.id = t.order_id
           WHERE o.conversation_id = $1) AS tickets,
         (SELECT count(*)::int FROM outbox_messages WHERE conversation_id = $1) AS messages,
         (SELECT count(*)::int FROM carts WHERE conversation_id = $1 AND closed_at IS NULL) AS open`,
      [conversationId],
    );
    return rows[0];
  };

  const ONE_ORDER = { orders: 1, events: 1, tickets: 1, messages: 1, open: 0 };

  it('T-16 T-18 two confirmations at once leave one order, one ticket and one message', async () => {
    const cart = await shown();

    const both = await Promise.all([
      inRestaurant((context) => place(context, cart)),
      inRestaurant((context) => place(context, cart)),
    ]);

    expect(both.map(({ outcome }) => outcome).sort()).toEqual(['already_placed', 'placed']);
    expect(await stored()).toEqual(ONE_ORDER);
  });

  it('undoes the whole confirmation with its transaction, and it can be repeated', async () => {
    const cart = await shown();

    await expect(
      inRestaurant(async (context) => {
        expect(await place(context, cart)).toMatchObject({ outcome: 'placed' });
        throw new Error('La reserva era de otro');
      }),
    ).rejects.toThrow('La reserva era de otro');

    expect(await stored()).toEqual({ orders: 0, events: 0, tickets: 0, messages: 0, open: 1 });
    expect(await load()).toEqual(cart);
    expect(await inRestaurant((context) => place(context, cart))).toMatchObject({
      outcome: 'placed',
    });
    expect(await stored()).toEqual(ONE_ORDER);
  });
});

function cartOf(result: { outcome: string } | { outcome: string; cart: Cart }): Cart {
  if (!('cart' in result)) {
    throw new Error(`El carrito no cambió: ${result.outcome}`);
  }
  return result.cart;
}
