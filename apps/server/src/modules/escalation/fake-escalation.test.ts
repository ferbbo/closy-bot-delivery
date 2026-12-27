import { randomUUID } from 'node:crypto';

import { describeEscalationContract } from '../../../test/support/contracts/escalation-contract.js';
import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import { FakeOutbox } from '../outbox/fake-outbox.js';
import { FakeEscalation } from './fake-escalation.js';

describeEscalationContract('FakeEscalation', () => {
  const alerts = new FakePanelAlerts();
  const outbox = new FakeOutbox(alerts);
  const escalation = new FakeEscalation({ outbox, alerts });
  return Promise.resolve({
    ...fakeHarness,
    escalation,
    outbox,
    alerts,
    createStaffUser: () => Promise.resolve(randomUUID()),
    createConversation: (restaurantId, turns) => {
      const conversationId = randomUUID();
      escalation.open(restaurantId, conversationId, turns);
      return Promise.resolve(conversationId);
    },
    turnsOf: (_restaurantId, conversationId) => Promise.resolve(escalation.turnsOf(conversationId)),
    closeConversation: (_restaurantId, conversationId) => {
      escalation.close(conversationId);
      return Promise.resolve();
    },
  });
});
