import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { newTurn } from '../../../test/support/contracts/orders-harness.js';
import { describeTurnEffectsContract } from '../../../test/support/contracts/turn-effects-contract.js';
import { contextWithoutDatabase } from '../../../test/support/restaurant-context.js';
import { FakeCarts } from '../cart/fake-carts.js';
import { type CatalogData, FakeCatalog } from '../catalog/fake-catalog.js';
import { FakeOrders } from '../orders/fake-orders.js';
import { FakeOutbox } from '../outbox/fake-outbox.js';
import { NO_CHANGES } from './fake-agent.js';
import { FakeTurnEffects } from './fake-turn-effects.js';

describeTurnEffectsContract('FakeTurnEffects', () => {
  const outbox = new FakeOutbox();
  const orders = new FakeOrders({ outbox });
  const catalog = new FakeCatalog();
  const carts = new FakeCarts({ catalog, orders });
  const loaded = new Map<string, CatalogData>();
  const loadCatalog = (restaurantId: string, data: CatalogData) => {
    loaded.set(restaurantId, data);
    catalog.load(restaurantId, data);
    return Promise.resolve();
  };
  return Promise.resolve({
    ...fakeHarness,
    effects: new FakeTurnEffects({ carts, orders }),
    carts,
    orders,
    outbox,
    loadCatalog,
    setPrice: (restaurantId, productId, price) => {
      const data = loaded.get(restaurantId) ?? { products: [], zones: [], openingHours: [] };
      return loadCatalog(restaurantId, {
        ...data,
        products: data.products.map((product) =>
          product.id === productId ? { ...product, price } : product,
        ),
      });
    },
    createStaffUser: () => Promise.resolve(randomUUID()),
    createConversation: () =>
      Promise.resolve({ conversationId: randomUUID(), customerId: randomUUID() }),
  });
});

describe('FakeTurnEffects', () => {
  it('gives the outcome that the test prepares, once, and keeps what it received', async () => {
    const effects = new FakeTurnEffects();
    const context = contextWithoutDatabase(randomUUID());
    const turn = {
      conversationId: randomUUID(),
      customerId: randomUUID(),
      origin: newTurn(),
      ending: { kind: 'reply', text: 'Listo' },
      changes: NO_CHANGES,
    } as const;
    effects.answerNext({ outcome: 'outdated' });

    expect(await effects.apply(context, turn)).toEqual({ outcome: 'outdated' });
    expect(await effects.apply(context, turn)).toMatchObject({ outcome: 'applied' });
    expect(effects.turns).toEqual([turn, turn]);
  });
});
