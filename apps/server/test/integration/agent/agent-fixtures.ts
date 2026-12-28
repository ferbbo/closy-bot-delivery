import { PostgresCarts } from '../../../src/modules/cart/postgres-carts.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import { PostgresOrders } from '../../../src/modules/orders/postgres-orders.js';
import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { recordingLogger } from '../../support/recording-logger.js';
import { configureRestaurant, createRestaurant } from '../support/fixtures.js';
import type { TestDatabase } from '../support/test-database.js';

let lastPhone = 573_400_000_000;
export const newPhone = () => (lastPhone += 1).toString();

/** The real catalog, carts and orders on Postgres. The kitchen and the outbox are fake. */
export function realServices() {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const alerts = new FakePanelAlerts();
  const outbox = new FakeOutbox(alerts);
  const kitchen = new FakeKitchen(alerts);
  const { logger, records } = recordingLogger();
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
  const catalog = new PostgresCatalog(clock);
  const carts = new PostgresCarts(catalog, orders, clock);
  return { clock, alerts, outbox, kitchen, orders, catalog, carts, logger, records };
}

/** One that takes every payment method: a new one takes none. */
export async function createOpenRestaurant(db: TestDatabase): Promise<string> {
  const { restaurantId } = await createRestaurant(db.owner);
  await configureRestaurant(db.owner, restaurantId, {
    paymentMethods: ['cash', 'nequi', 'transfer'],
  });
  return restaurantId;
}

export async function setPrice(db: TestDatabase, productId: string, price: number): Promise<void> {
  await db.owner.query('UPDATE products SET price = $2 WHERE id = $1', [productId, price]);
}
