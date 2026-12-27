import type { RestaurantContext } from '../../../src/platform/database/database.js';

/**
 * What a contract needs from whoever proves that an implementation meets it. The fake one answers
 * from memory; the real one, from a Postgres of `createTestDatabase()`.
 */
export interface ContractHarness {
  createRestaurant: () => Promise<string>;
  /** Runs the work in its own transaction: `Database.withRestaurant` for the real one. */
  inRestaurant: <T>(
    restaurantId: string,
    work: (context: RestaurantContext) => Promise<T>,
  ) => Promise<T>;
  close: () => Promise<void>;
}
