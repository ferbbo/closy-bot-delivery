import { randomUUID } from 'node:crypto';

import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { describeConversationsContract } from '../../../test/support/contracts/conversations-contract.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import { FakeConversations } from './fake-conversations.js';
import { FakeEscalation } from './fake-escalation.js';

describeConversationsContract('FakeConversations', () => {
  const escalation = new FakeEscalation();
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const conversations = new FakeConversations(escalation, clock);
  return Promise.resolve({
    ...fakeHarness,
    conversations,
    escalation,
    clock,
    createStaffUser: () => Promise.resolve(randomUUID()),
    createConversation: (restaurantId, customer) => {
      const conversationId = randomUUID();
      escalation.open(restaurantId, conversationId);
      conversations.open(restaurantId, conversationId, customer);
      return Promise.resolve(conversationId);
    },
    closeConversation: (_restaurantId, conversationId) => {
      escalation.close(conversationId);
      conversations.close(conversationId);
      return Promise.resolve();
    },
    writeMessage: (_restaurantId, conversationId, message) =>
      Promise.resolve(conversations.write(conversationId, message)),
  });
});
