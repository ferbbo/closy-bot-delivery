import type { RestaurantContext } from '../../platform/database/database.js';
import {
  Catalog,
  type DeliveryAddress,
  type DeliveryQuote,
  type DeliveryZone,
  type MenuSearch,
  type OpeningHours,
  type OpeningWindow,
  type OpenStatus,
  type Product,
} from './catalog.js';

export interface CatalogData {
  products: Product[];
  zones: (DeliveryZone & { active: boolean })[];
  openingHours: OpeningWindow[];
}

/**
 * In memory. Its search only finds the exact words, and it does not calculate the hours: with any
 * window it is open, unless the test says otherwise.
 */
export class FakeCatalog extends Catalog {
  private readonly restaurants = new Map<string, CatalogData>();
  private readonly statuses = new Map<string, OpenStatus>();

  /** Replaces everything the restaurant had. */
  load(restaurantId: string, data: CatalogData): void {
    this.restaurants.set(restaurantId, structuredClone(data));
  }

  setOpenStatus(restaurantId: string, status: OpenStatus): void {
    this.statuses.set(restaurantId, status);
  }

  listProducts(context: RestaurantContext): Promise<Product[]> {
    return Promise.resolve(structuredClone(this.dataOf(context).products));
  }

  async getMenu(context: RestaurantContext): Promise<Product[]> {
    return (await this.listProducts(context)).flatMap((product) => asOffered(product) ?? []);
  }

  async searchMenu(context: RestaurantContext, query: string): Promise<MenuSearch> {
    const words = normalize(query).split(' ').filter(Boolean);
    const matches = (await this.listProducts(context)).filter(
      ({ name, description, category }) =>
        words.length > 0 &&
        words.every((word) => containsWords(`${name} ${description} ${category}`, word)),
    );
    return {
      products: matches.flatMap((product) => asOffered(product) ?? []),
      soldOut: matches.filter((product) => !asOffered(product)).map(({ name }) => name),
    };
  }

  setProductAvailability(
    context: RestaurantContext,
    productId: string,
    available: boolean,
  ): Promise<{ found: boolean }> {
    return setAvailability(this.dataOf(context).products, productId, available);
  }

  setModifierAvailability(
    context: RestaurantContext,
    modifierId: string,
    available: boolean,
  ): Promise<{ found: boolean }> {
    const modifiers = this.dataOf(context).products.flatMap(({ modifierGroups }) =>
      modifierGroups.flatMap((group) => group.modifiers),
    );
    return setAvailability(modifiers, modifierId, available);
  }

  listDeliveryZones(context: RestaurantContext): Promise<DeliveryZone[]> {
    const active = this.dataOf(context).zones.filter((zone) => zone.active);
    return Promise.resolve(
      active.map(({ id, name, neighborhoods, fee }) => ({
        id,
        name,
        neighborhoods: [...neighborhoods],
        fee,
      })),
    );
  }

  async quoteDelivery(
    context: RestaurantContext,
    { address, neighborhood }: DeliveryAddress,
  ): Promise<DeliveryQuote> {
    const named = (await this.listDeliveryZones(context)).flatMap((zone) =>
      [zone.name, ...zone.neighborhoods]
        .filter((name) => containsWords(neighborhood ?? address, name))
        .map((name) => ({ zone, name })),
    );
    const zones = new Set(
      named
        .filter(({ name }) => !named.some((other) => isPartOf(name, other.name)))
        .map(({ zone }) => zone),
    );
    const [zone] = zones;
    if (zone && zones.size === 1) {
      return { outcome: 'covered', zone };
    }
    return {
      outcome: !zone && neighborhood !== null ? 'out_of_coverage' : 'needs_neighborhood',
    };
  }

  getOpeningHours(context: RestaurantContext): Promise<OpeningHours> {
    const windows = this.dataOf(context).openingHours;
    return Promise.resolve({
      windows: structuredClone(windows),
      status:
        this.statuses.get(context.restaurantId) ??
        (windows.length > 0 ? { open: true } : { open: false, opensAt: null }),
    });
  }

  private dataOf({ restaurantId }: RestaurantContext): CatalogData {
    return this.restaurants.get(restaurantId) ?? { products: [], zones: [], openingHours: [] };
  }
}

/** The product with only its available modifiers, or undefined if it cannot be ordered. */
function asOffered(product: Product): Product | undefined {
  const modifierGroups = product.modifierGroups.map((group) => ({
    ...group,
    modifiers: group.modifiers.filter(({ available }) => available),
  }));
  const complete = modifierGroups.every(
    ({ modifiers, minChoices }) => modifiers.length >= minChoices,
  );
  return product.available && complete ? { ...product, modifierGroups } : undefined;
}

function setAvailability(
  rows: { id: string; available: boolean }[],
  id: string,
  available: boolean,
): Promise<{ found: boolean }> {
  const row = rows.find((candidate) => candidate.id === id);
  if (row) {
    row.available = available;
  }
  return Promise.resolve({ found: row !== undefined });
}

/** Lower case, without accents, and only words separated by one space. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function containsWords(text: string, words: string): boolean {
  return ` ${normalize(text)} `.includes(` ${normalize(words)} `);
}

function isPartOf(name: string, other: string): boolean {
  return normalize(name) !== normalize(other) && containsWords(other, name);
}
