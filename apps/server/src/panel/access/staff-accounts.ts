import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../../platform/database/generated/client.js';
import { hashPassword, newPassword } from './passwords.js';
import { normalizeUsername } from './username.js';

/** Easy to write in a tablet, and the same for Postgres and for the code when in lower case. */
export const USERNAME = /^[a-z0-9][a-z0-9._-]{2,59}$/;

interface Who {
  /** The id that Meta gives to the number of the restaurant. */
  phoneNumberId: string;
  username: string;
}

type Failure =
  | { outcome: 'invalid_username' }
  | { outcome: 'unknown_restaurant' }
  | { outcome: 'taken' }
  | { outcome: 'unknown_username' };

export type AccountOutcome =
  /** The password is not stored anywhere: this is the only time that somebody sees it. */
  { outcome: 'done'; restaurant: string; username: string; password?: string } | Failure;

/**
 * Creates and changes the accesses to the panel. It connects as the owner of the tables, because the
 * application can read `staff_users` but not write it. So no row policy applies here, and every
 * change names its restaurant.
 */
export class StaffAccounts {
  private readonly prisma: PrismaClient;

  constructor(ownerUrl: string) {
    this.prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl }) });
  }

  close(): Promise<void> {
    return this.prisma.$disconnect();
  }

  async create({ name, ...who }: Who & { name: string }): Promise<AccountOutcome> {
    const username = normalizeUsername(who.username);
    if (!USERNAME.test(username)) {
      return { outcome: 'invalid_username' };
    }
    const restaurant = await this.findRestaurant(who.phoneNumberId);
    if (!restaurant) {
      return { outcome: 'unknown_restaurant' };
    }
    const password = newPassword();
    const { count } = await this.prisma.staffUser.createMany({
      data: {
        restaurantId: restaurant.id,
        username,
        name,
        passwordHash: await hashPassword(password),
      },
      skipDuplicates: true,
    });
    return count === 0
      ? { outcome: 'taken' }
      : { outcome: 'done', restaurant: restaurant.name, username, password };
  }

  /** It also lets back in who was deactivated: never with the password they had. */
  async changePassword(who: Who): Promise<AccountOutcome> {
    const password = newPassword();
    const passwordHash = await hashPassword(password);
    const result = await this.update(who, { passwordHash, active: true });
    return result.outcome === 'done' ? { ...result, password } : result;
  }

  deactivate(who: Who): Promise<AccountOutcome> {
    return this.update(who, { active: false });
  }

  private async update(
    who: Who,
    data: { passwordHash?: string; active: boolean },
  ): Promise<AccountOutcome> {
    const username = normalizeUsername(who.username);
    const restaurant = await this.findRestaurant(who.phoneNumberId);
    if (!restaurant) {
      return { outcome: 'unknown_restaurant' };
    }
    const { count } = await this.prisma.staffUser.updateMany({
      where: { restaurantId: restaurant.id, username },
      data,
    });
    return count === 0
      ? { outcome: 'unknown_username' }
      : { outcome: 'done', restaurant: restaurant.name, username };
  }

  private findRestaurant(phoneNumberId: string): Promise<{ id: string; name: string } | null> {
    return this.prisma.restaurant.findUnique({
      where: { whatsappPhoneNumberId: phoneNumberId },
      select: { id: true, name: true },
    });
  }
}
