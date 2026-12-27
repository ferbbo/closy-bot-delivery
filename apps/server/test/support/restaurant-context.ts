import type { RestaurantContext } from '../../src/platform/database/database.js';

/** For code that only uses fakes. Whoever touches the database with it finds out at once. */
export function contextWithoutDatabase(restaurantId: string): RestaurantContext {
  return {
    restaurantId,
    get tx(): never {
      throw new Error('Este contexto no tiene base de datos: usa createTestDatabase()');
    },
  };
}
