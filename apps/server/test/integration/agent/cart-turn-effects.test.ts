import { CartTurnEffects } from '../../../src/modules/agent/tools/cart-turn-effects.js';
import { describeTurnEffectsContract } from '../../support/contracts/turn-effects-contract.js';
import { loadCatalog } from '../support/catalog.js';
import { createConversation, createStaffUser } from '../support/fixtures.js';
import { createTestDatabase } from '../support/test-database.js';
import { createOpenRestaurant, newPhone, realServices, setPrice } from './agent-fixtures.js';

describeTurnEffectsContract('CartTurnEffects', async () => {
  const db = await createTestDatabase();
  const { carts, orders, outbox } = realServices();
  return {
    effects: new CartTurnEffects(carts, orders),
    carts,
    orders,
    outbox,
    createRestaurant: () => createOpenRestaurant(db),
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    loadCatalog: (restaurantId, data) => loadCatalog(db, restaurantId, data),
    setPrice: (_restaurantId, productId, price) => setPrice(db, productId, price),
    createStaffUser: (restaurantId) => createStaffUser(db.owner, restaurantId),
    createConversation: (restaurantId) =>
      db.database.withRestaurant(restaurantId, (context) =>
        createConversation(context, newPhone()),
      ),
    close: () => db.drop(),
  };
});
