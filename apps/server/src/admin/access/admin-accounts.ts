import { PrismaPg } from '@prisma/adapter-pg';

import { hashPassword, newPassword } from '../../panel/access/passwords.js';
import { USERNAME } from '../../panel/access/staff-accounts.js';
import { normalizeUsername } from '../../panel/access/username.js';
import { PrismaClient } from '../../platform/database/generated/client.js';

export type AdminAccountOutcome =
  /** The password is not stored anywhere: this is the only time that somebody sees it. */
  | { outcome: 'done'; username: string; password?: string }
  | { outcome: 'invalid_username' | 'taken' | 'unknown_username' };

/**
 * Creates and changes the accesses to the administration. It connects as the owner of the tables:
 * the application can neither write them nor read them.
 */
export class AdminAccounts {
  private readonly prisma: PrismaClient;

  constructor(ownerUrl: string) {
    this.prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl }) });
  }

  close(): Promise<void> {
    return this.prisma.$disconnect();
  }

  async create(wanted: string, name: string): Promise<AdminAccountOutcome> {
    const username = normalizeUsername(wanted);
    if (!USERNAME.test(username)) {
      return { outcome: 'invalid_username' };
    }
    const password = newPassword();
    const { count } = await this.prisma.adminUser.createMany({
      data: { username, name, passwordHash: await hashPassword(password) },
      skipDuplicates: true,
    });
    return count === 0 ? { outcome: 'taken' } : { outcome: 'done', username, password };
  }

  /** It also lets back in who was deactivated: never with the password they had. */
  async changePassword(username: string): Promise<AdminAccountOutcome> {
    const password = newPassword();
    const passwordHash = await hashPassword(password);
    const result = await this.update(username, { passwordHash, active: true });
    return result.outcome === 'done' ? { ...result, password } : result;
  }

  deactivate(username: string): Promise<AdminAccountOutcome> {
    return this.update(username, { active: false });
  }

  private async update(
    wanted: string,
    data: { passwordHash?: string; active: boolean },
  ): Promise<AdminAccountOutcome> {
    const username = normalizeUsername(wanted);
    const { count } = await this.prisma.adminUser.updateMany({ where: { username }, data });
    return count === 0 ? { outcome: 'unknown_username' } : { outcome: 'done', username };
  }
}
