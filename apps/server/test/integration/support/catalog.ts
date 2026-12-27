import type { CatalogData } from '../../../src/modules/catalog/fake-catalog.js';
import type { TestDatabase } from './test-database.js';

/** The menu and the zones as the application; the hours, as the owner, who is the one that may. */
export async function loadCatalog(
  db: TestDatabase,
  restaurantId: string,
  data: CatalogData,
): Promise<void> {
  await db.database.withRestaurant(restaurantId, async ({ tx }) => {
    for (const { modifierGroups, ...product } of data.products) {
      await tx.product.create({ data: { restaurantId, ...product } });
      for (const { modifiers, ...group } of modifierGroups) {
        await tx.modifierGroup.create({ data: { restaurantId, productId: product.id, ...group } });
        await tx.modifier.createMany({
          data: modifiers.map((row) => ({ restaurantId, modifierGroupId: group.id, ...row })),
        });
      }
    }
    await tx.deliveryZone.createMany({ data: data.zones.map((row) => ({ restaurantId, ...row })) });
  });
  await setOpeningHours(db, restaurantId, data.openingHours);
}

export async function setOpeningHours(db: TestDatabase, restaurantId: string, hours: unknown) {
  await db.owner.query('UPDATE restaurants SET opening_hours = $2 WHERE id = $1', [
    restaurantId,
    JSON.stringify(hours),
  ]);
}
