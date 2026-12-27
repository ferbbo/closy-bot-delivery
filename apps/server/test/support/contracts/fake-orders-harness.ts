import { randomUUID } from 'node:crypto';

import { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import { FakeOrders } from '../../../src/modules/orders/fake-orders.js';
import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { fakeHarness } from './fake-harness.js';
import { exampleContent, type OrdersHarness } from './orders-harness.js';

/** `FakeOrders` with everything around it, for its own contract and the one of the payments. */
export function fakeOrdersHarness(): OrdersHarness & { orders: FakeOrders } {
  const alerts = new FakePanelAlerts();
  const kitchen = new FakeKitchen(alerts);
  const outbox = new FakeOutbox(alerts);
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const orders = new FakeOrders({ kitchen, outbox, alerts, clock });
  return {
    ...fakeHarness,
    orders,
    kitchen,
    outbox,
    alerts,
    clock,
    configure: (restaurantId, settings) => {
      orders.configure(restaurantId, settings);
      return Promise.resolve();
    },
    createStaffUser: () => Promise.resolve(randomUUID()),
    createDraft: (
      _restaurantId,
      customer = { customerId: randomUUID(), conversationId: randomUUID() },
    ) =>
      Promise.resolve({
        cartId: randomUUID(),
        customerId: customer.customerId,
        conversationId: customer.conversationId,
        content: exampleContent({
          burgerId: randomUUID(),
          cheeseId: randomUUID(),
          friesId: randomUUID(),
          zoneId: randomUUID(),
        }),
      }),
    historyOf: (_restaurantId, orderId) => Promise.resolve(orders.historyOf(orderId)),
  };
}
