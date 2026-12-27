import { fakeOrdersHarness } from '../../../test/support/contracts/fake-orders-harness.js';
import { describeOrdersContract } from '../../../test/support/contracts/orders-contract.js';

describeOrdersContract('FakeOrders', () => Promise.resolve(fakeOrdersHarness()));
