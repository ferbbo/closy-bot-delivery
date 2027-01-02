import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import {
  type Account,
  PasswordAccess,
  type SignInRequest,
  type SignInResult,
} from '../../panel/access/password-access.js';
import { SessionTokens } from '../../panel/access/session-tokens.js';
import type { Clock } from '../../platform/clock/clock.js';
import type { Database } from '../../platform/database/database.js';
import type { AppLogger } from '../../platform/logging/app-logger.js';
import type { AdminView } from '../api.js';

const whoSchema = z.object({ adminUserId: z.guid() });

type Who = z.infer<typeof whoSchema>;

/**
 * Who may use the administration of the service (F-29). It works like the access to the panel, but
 * nothing of one is worth anything in the other: accounts, attempts, tokens and cookies are apart.
 */
export class AdminAccess {
  private readonly access: PasswordAccess<Who, AdminView>;

  constructor(
    private readonly database: Database,
    clock: Clock,
    secret: string,
    logger: AppLogger,
  ) {
    this.access = new PasswordAccess(
      {
        // It looks for nobody when there is no account: the same work, so the same time.
        findByUsername: async (username) =>
          this.find({
            adminUserId: (await database.findAdminUserByUsername(username)) ?? randomUUID(),
          }),
        find: (who) => this.find(who),
      },
      new SessionTokens(secret, 'admin', whoSchema),
      clock,
      logger.for(AdminAccess.name),
    );
  }

  signIn(request: SignInRequest): Promise<SignInResult<AdminView>> {
    return this.access.signIn(request);
  }

  /** Null as soon as the account is deactivated, its password changes or its time is over. */
  sessionOf(token: string): Promise<AdminView | null> {
    return this.access.sessionOf(token);
  }

  private async find(who: Who): Promise<Account<Who, AdminView> | null> {
    const found = await this.database.readAdminUser(who.adminUserId);
    return found ? { who, session: { name: found.name }, passwordHash: found.passwordHash } : null;
  }
}
