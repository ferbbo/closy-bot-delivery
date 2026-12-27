import { randomUUID } from 'node:crypto';

import { fakeOrdersHarness } from '../../../test/support/contracts/fake-orders-harness.js';
import { describePaymentsContract } from '../../../test/support/contracts/payments-contract.js';
import { FakePayments } from './fake-payments.js';

describePaymentsContract('FakePayments', () => {
  const harness = fakeOrdersHarness();
  const payments = new FakePayments(harness.orders);
  return Promise.resolve({
    ...harness,
    payments,
    createImage: (restaurantId, conversationId) => {
      const messageId = randomUUID();
      payments.addImage({ restaurantId, conversationId, messageId });
      return Promise.resolve(messageId);
    },
  });
});
