import { randomUUID } from 'node:crypto';

import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { describeKitchenContract } from '../../../test/support/contracts/kitchen-contract.js';
import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import { FakeKitchen } from './fake-kitchen.js';

describeKitchenContract('FakeKitchen', () => {
  const alerts = new FakePanelAlerts();
  const kitchen = new FakeKitchen(alerts);
  return Promise.resolve({
    ...fakeHarness,
    kitchen,
    alerts,
    createOrder: () =>
      Promise.resolve({
        orderId: randomUUID(),
        orderCode: 'A1',
        items: [{ name: 'Hamburguesa', quantity: 2, modifiers: ['Queso'], notes: 'Sin cebolla' }],
        address: 'Calle 1 # 2-3',
        total: 51_000,
        paymentMethod: 'cash' as const,
      }),
    countTickets: (restaurantId, orderId) =>
      Promise.resolve(
        kitchen.tickets.filter(
          (published) =>
            published.restaurantId === restaurantId && published.ticket.orderId === orderId,
        ).length,
      ),
  });
});
