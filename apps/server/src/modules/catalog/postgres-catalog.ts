import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import {
  Catalog,
  type DeliveryAddress,
  type DeliveryQuote,
  type DeliveryZone,
  type MenuSearch,
  type OpeningHours,
  openingHoursSchema,
  type Product,
} from './catalog.js';
import { quoteDelivery } from './delivery-coverage.js';
import { asOffered, searchProducts } from './menu.js';
import { openStatusAt } from './opening-status.js';

/** A menu is small: it is read complete, and the rules are applied here. */
@Injectable()
export class PostgresCatalog extends Catalog {
  constructor(private readonly clock: Clock) {
    super();
  }

  /**
   * Always in the same order, so that the customer and the panel see the same menu twice. It is one
   * statement on purpose: with one for each table, a menu that is loaded in the middle would give
   * the old price of a dish with the new one of its sizes.
   */
  listProducts({ tx, restaurantId }: RestaurantContext): Promise<Product[]> {
    return tx.$queryRaw<Product[]>`
      SELECT p.id, p.name, p.description, p.category, p.price, p.available,
        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', g.id,
              'name', g.name,
              'minChoices', g.min_choices,
              'maxChoices', g.max_choices,
              'modifiers', COALESCE((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', m.id,
                    'name', m.name,
                    'additionalPrice', m.additional_price,
                    'available', m.available
                  ) ORDER BY m.additional_price, m.name, m.id)
                FROM modifiers m
                WHERE m.restaurant_id = g.restaurant_id AND m.modifier_group_id = g.id
              ), '[]'::jsonb)
            ) ORDER BY g.min_choices DESC, g.name, g.id)
          FROM modifier_groups g
          WHERE g.restaurant_id = p.restaurant_id AND g.product_id = p.id
        ), '[]'::jsonb) AS "modifierGroups"
      FROM products p
      WHERE p.restaurant_id = ${restaurantId}::uuid
      ORDER BY p.category, p.name, p.id`;
  }

  async getMenu(context: RestaurantContext): Promise<Product[]> {
    return (await this.listProducts(context)).flatMap((product) => asOffered(product) ?? []);
  }

  async searchMenu(context: RestaurantContext, query: string): Promise<MenuSearch> {
    return searchProducts(await this.listProducts(context), query);
  }

  async setProductAvailability(
    { tx, restaurantId }: RestaurantContext,
    productId: string,
    available: boolean,
  ): Promise<{ found: boolean }> {
    const { count } = await tx.product.updateMany({
      where: { restaurantId, id: productId },
      data: { available },
    });
    return { found: count > 0 };
  }

  async setModifierAvailability(
    { tx, restaurantId }: RestaurantContext,
    modifierId: string,
    available: boolean,
  ): Promise<{ found: boolean }> {
    const { count } = await tx.modifier.updateMany({
      where: { restaurantId, id: modifierId },
      data: { available },
    });
    return { found: count > 0 };
  }

  async listDeliveryZones({ tx, restaurantId }: RestaurantContext): Promise<DeliveryZone[]> {
    return tx.deliveryZone.findMany({
      where: { restaurantId, active: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, neighborhoods: true, fee: true },
    });
  }

  async quoteDelivery(
    context: RestaurantContext,
    address: DeliveryAddress,
  ): Promise<DeliveryQuote> {
    return quoteDelivery(await this.listDeliveryZones(context), address);
  }

  async getOpeningHours({ tx, restaurantId }: RestaurantContext): Promise<OpeningHours> {
    const restaurant = await tx.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { openingHours: true },
    });
    const windows = openingHoursSchema.safeParse(restaurant.openingHours);
    if (!windows.success) {
      throw new SafeError('El horario guardado del restaurante no es válido');
    }
    return { windows: windows.data, status: openStatusAt(windows.data, this.clock.now()) };
  }
}
