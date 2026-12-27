import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { describeCatalogContract } from '../../../test/support/contracts/catalog-contract.js';
import { fakeHarness } from '../../../test/support/contracts/fake-harness.js';
import { contextWithoutDatabase } from '../../../test/support/restaurant-context.js';
import { FakeCatalog } from './fake-catalog.js';

describeCatalogContract('FakeCatalog', () => {
  const catalog = new FakeCatalog();
  return Promise.resolve({
    ...fakeHarness,
    catalog,
    load: (restaurantId, data) => {
      catalog.load(restaurantId, data);
      return Promise.resolve();
    },
  });
});

describe('FakeCatalog', () => {
  it('is open or closed as the test decides, without calculating the hours', async () => {
    const context = contextWithoutDatabase(randomUUID());
    const catalog = new FakeCatalog();
    const status = { open: false, opensAt: new Date('2026-12-28T16:00:00Z') } as const;
    catalog.setOpenStatus(context.restaurantId, status);

    expect(await catalog.getOpeningHours(context)).toEqual({ windows: [], status });
  });
});
