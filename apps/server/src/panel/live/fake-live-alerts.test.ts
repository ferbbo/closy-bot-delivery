import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { describeLiveAlertsContract } from '../../../test/support/contracts/live-alerts-contract.js';
import { FakeLiveAlerts } from './fake-live-alerts.js';

describeLiveAlertsContract('FakeLiveAlerts', () => {
  const live = new FakeLiveAlerts();
  return Promise.resolve({
    createRestaurant: fakeHarness.createRestaurant,
    close: fakeHarness.close,
    live,
    publish: (restaurantId, alert) => {
      live.send({ restaurantId, alert });
      return Promise.resolve();
    },
    interrupt: () => {
      live.reconnect();
      return Promise.resolve();
    },
  });
});
