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

  /** Always in the same order, so that the customer and the panel see the same menu twice. */
  async listProducts({ tx, restaurantId }: RestaurantContext): Promise<Product[]> {
    return tx.product.findMany({
      where: { restaurantId },
      orderBy: [{ category: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        description: true,
        category: true,
        price: true,
        available: true,
        modifierGroups: {
          orderBy: [{ minChoices: 'desc' }, { name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            minChoices: true,
            maxChoices: true,
            modifiers: {
              orderBy: [{ additionalPrice: 'asc' }, { name: 'asc' }, { id: 'asc' }],
              select: { id: true, name: true, additionalPrice: true, available: true },
            },
          },
        },
      },
    });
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
