import { randomUUID } from 'node:crypto';

import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { describePanelAccessContract } from '../../../test/support/contracts/panel-access-contract.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import { FakePanelAccess } from './fake-panel-access.js';

describePanelAccessContract('FakePanelAccess', () => {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const access = new FakePanelAccess(clock);
  return Promise.resolve({
    createRestaurant: fakeHarness.createRestaurant,
    close: fakeHarness.close,
    access,
    clock,
    createStaffUser: (restaurantId, account) => {
      const { staffUserId } = access.add({ restaurantId, staffUserId: randomUUID(), ...account });
      return Promise.resolve(staffUserId);
    },
    deactivate: (staffUserId) => {
      access.deactivate(staffUserId);
      return Promise.resolve();
    },
    setPassword: (staffUserId, password) => {
      access.setPassword(staffUserId, password);
      return Promise.resolve();
    },
  });
});
