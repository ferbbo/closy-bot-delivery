import { z } from 'zod';

import type { RestaurantContext } from '../../platform/database/database.js';

/** Prices and fees are integers in pesos. Nothing internal, such as costs, is ever added here. */
export interface Product {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  available: boolean;
  modifierGroups: ModifierGroup[];
}

/** Variants ("choose one") have a minimum; additions do not. */
export interface ModifierGroup {
  id: string;
  name: string;
  minChoices: number;
  maxChoices: number;
  modifiers: Modifier[];
}

export interface Modifier {
  id: string;
  name: string;
  additionalPrice: number;
  available: boolean;
}

export interface MenuSearch {
  /** Only what can be ordered, as in `getMenu`. */
  products: Product[];
  /** Names of what matches but is sold out. Without identifier, because it cannot be ordered. */
  soldOut: string[];
}

export interface DeliveryZone {
  id: string;
  name: string;
  neighborhoods: string[];
  fee: number;
}

/** As the customer gave it. The neighborhood is null if they did not say one apart. */
export interface DeliveryAddress {
  address: string;
  neighborhood: string | null;
}

export type DeliveryQuote =
  | { outcome: 'covered'; zone: DeliveryZone }
  /** It names more than one zone, or none and the customer did not say the neighborhood apart. */
  | { outcome: 'needs_neighborhood' }
  /** The customer said the neighborhood, and no active zone covers it: there is no order (F-03). */
  | { outcome: 'out_of_coverage' };

const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * How `restaurants.opening_hours` is stored, in the time zone of the restaurant. The day is the one
 * when it opens, from 0 for Sunday. A `close` equal to `open` or before it is of the next day.
 */
export const openingHoursSchema = z.array(
  z.object({
    day: z.number().int().min(0).max(6),
    open: timeOfDaySchema,
    close: timeOfDaySchema,
  }),
);

export type OpeningWindow = z.infer<typeof openingHoursSchema>[number];

export type OpenStatus =
  | { open: true }
  /** Null when no window says when it opens again. */
  | { open: false; opensAt: Date | null };

export interface OpeningHours {
  windows: OpeningWindow[];
  /** Right now, according to `Clock`. */
  status: OpenStatus;
}

/** Everything is read from the database each time: a price or a sold out dish is never cached. */
export abstract class Catalog {
  /** Everything, with what is sold out marked: for the cart to check and for the panel to manage. */
  abstract listProducts(context: RestaurantContext): Promise<Product[]>;

  /**
   * What a customer may be offered (F-02). It leaves out sold out products and modifiers, and the
   * products whose mandatory groups no longer have enough options.
   */
  abstract getMenu(context: RestaurantContext): Promise<Product[]>;

  /** By name, description and category, without looking at accents or capitals. */
  abstract searchMenu(context: RestaurantContext, query: string): Promise<MenuSearch>;

  /** `found: false` if this restaurant has no such product. */
  abstract setProductAvailability(
    context: RestaurantContext,
    productId: string,
    available: boolean,
  ): Promise<{ found: boolean }>;

  /** `found: false` if this restaurant has no such modifier. */
  abstract setModifierAvailability(
    context: RestaurantContext,
    modifierId: string,
    available: boolean,
  ): Promise<{ found: boolean }>;

  /** Only the active ones. */
  abstract listDeliveryZones(context: RestaurantContext): Promise<DeliveryZone[]>;

  /**
   * Looks for the names of the zones and their neighborhoods as whole words: in the neighborhood
   * if there is one, and otherwise in the address. The longest name wins over one it contains.
   */
  abstract quoteDelivery(
    context: RestaurantContext,
    address: DeliveryAddress,
  ): Promise<DeliveryQuote>;

  abstract getOpeningHours(context: RestaurantContext): Promise<OpeningHours>;
}
