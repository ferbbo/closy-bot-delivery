import { Body, Get, HttpCode, NotFoundException, Param, Put } from '@nestjs/common';
import { z } from 'zod';

import { Catalog, type Product } from '../../modules/catalog/catalog.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import type { StaffSession } from '../access/panel-access.js';
import { CurrentStaff } from '../access/staff-guard.js';
import { PanelController } from '../http/panel-controller.js';
import { ValidPipe } from '../http/valid-pipe.js';
import type { MenuProductView } from './api.js';

const idSchema = z.guid();
/** How it ends, and not «change it»: two tablets at once do not undo each other. */
const availabilitySchema = z.object({ available: z.boolean() });
type Availability = z.infer<typeof availabilitySchema>;

@PanelController('menu')
export class MenuController {
  constructor(
    private readonly database: Database,
    private readonly catalog: Catalog,
    private readonly appLogger: AppLogger,
  ) {}

  /** Every dish and its options, by category. */
  @Get()
  menu(@CurrentStaff() { restaurantId }: StaffSession): Promise<MenuProductView[]> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const products = await this.catalog.listProducts(context);
      const offered = new Set((await this.catalog.getMenu(context)).map(({ id }) => id));
      return products.map((product) => viewOf(product, offered.has(product.id)));
    });
  }

  @Put('products/:productId')
  @HttpCode(204)
  setProduct(
    @CurrentStaff() staff: StaffSession,
    @Param('productId', new ValidPipe(idSchema)) productId: string,
    @Body(new ValidPipe(availabilitySchema)) { available }: Availability,
  ): Promise<void> {
    return this.change(staff, available, (context) =>
      this.catalog.setProductAvailability(context, productId, available),
    );
  }

  @Put('modifiers/:modifierId')
  @HttpCode(204)
  setModifier(
    @CurrentStaff() staff: StaffSession,
    @Param('modifierId', new ValidPipe(idSchema)) modifierId: string,
    @Body(new ValidPipe(availabilitySchema)) { available }: Availability,
  ): Promise<void> {
    return this.change(staff, available, (context) =>
      this.catalog.setModifierAvailability(context, modifierId, available),
    );
  }

  private async change(
    { restaurantId, staffUserId }: StaffSession,
    available: boolean,
    set: (context: RestaurantContext) => Promise<{ found: boolean }>,
  ): Promise<void> {
    const { found } = await this.database.withRestaurant(restaurantId, set);
    if (!found) {
      throw new NotFoundException();
    }
    // The only trace of who did it: the catalog does not keep it (D-167).
    this.appLogger.for(MenuController.name).info('Cambió la disponibilidad de algo del menú', {
      restaurant_id: restaurantId,
      staff_user_id: staffUserId,
      status: available ? 'available' : 'sold_out',
    });
  }
}

function viewOf(
  { id, name, category, price, available, modifierGroups }: Product,
  isOffered: boolean,
): MenuProductView {
  return {
    id,
    name,
    category,
    price,
    available,
    isOffered,
    modifierGroups: modifierGroups.map((group) => ({
      id: group.id,
      name: group.name,
      modifiers: group.modifiers.map((modifier) => ({
        id: modifier.id,
        name: modifier.name,
        additionalPrice: modifier.additionalPrice,
        available: modifier.available,
      })),
    })),
  };
}
