import { randomUUID } from 'node:crypto';

import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { describeOutboxContract } from '../../../test/support/contracts/outbox-contract.js';
import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import { FakeOutbox } from './fake-outbox.js';

describeOutboxContract('FakeOutbox', () => {
  const alerts = new FakePanelAlerts();
  const outbox = new FakeOutbox(alerts);
  return Promise.resolve({
    ...fakeHarness,
    outbox,
    alerts,
    createConversation: () => Promise.resolve(randomUUID()),
    createStaffUser: () => Promise.resolve(randomUUID()),
    send: (_restaurantId, outboxMessageId) => Promise.resolve(outbox.markSent(outboxMessageId)),
    statusOf: (_restaurantId, outboxMessageId) =>
      Promise.resolve(outbox.find(outboxMessageId).status),
  });
});
