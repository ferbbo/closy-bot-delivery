import { randomUUID } from 'node:crypto';

import { contextWithoutDatabase } from '../restaurant-context.js';
import type { ContractHarness } from './harness.js';

/** The part that every fake shares. */
export const fakeHarness: ContractHarness = {
  createRestaurant: () => Promise.resolve(randomUUID()),
  inRestaurant: (restaurantId, work) => work(contextWithoutDatabase(restaurantId)),
  close: () => Promise.resolve(),
};
