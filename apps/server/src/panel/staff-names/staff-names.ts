import { Injectable } from '@nestjs/common';

import type { RestaurantContext } from '../../platform/database/database.js';
import { SafeError } from '../../platform/logging/safe-error.js';

/** Who is each `staffUserId` that the modules return, to say it on the screens. */
@Injectable()
export class StaffNames {
  /**
   * Also of who no longer works there. The function fails with an identifier that was not asked
   * for, or that is of another restaurant.
   */
  async of(
    { tx, restaurantId }: RestaurantContext,
    staffUserIds: string[],
  ): Promise<(staffUserId: string) => string> {
    const staff = await tx.staffUser.findMany({
      where: { restaurantId, id: { in: staffUserIds } },
      select: { id: true, name: true },
    });
    const names = new Map(staff.map(({ id, name }) => [id, name]));
    return (staffUserId) => {
      const name = names.get(staffUserId);
      if (name === undefined) {
        throw new SafeError('Se pide el nombre de alguien que no es de su restaurante');
      }
      return name;
    };
  }
}
