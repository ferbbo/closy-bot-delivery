import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type { Clock } from '../../platform/clock/clock.js';
import type { Database } from '../../platform/database/database.js';
import type { AppLogger } from '../../platform/logging/app-logger.js';
import {
  PanelAccess,
  type SignInOutcome,
  type SignInRequest,
  type StaffSession,
} from './panel-access.js';
import { type Account, PasswordAccess } from './password-access.js';
import { SessionTokens } from './session-tokens.js';

const whoSchema = z.object({ staffUserId: z.guid(), restaurantId: z.guid() });

type Who = z.infer<typeof whoSchema>;

export class PostgresPanelAccess extends PanelAccess {
  private readonly access: PasswordAccess<Who, StaffSession>;

  constructor(
    private readonly database: Database,
    clock: Clock,
    secret: string,
    logger: AppLogger,
  ) {
    super();
    this.access = new PasswordAccess(
      {
        findByUsername: (username) => this.findByUsername(username),
        find: (who) => this.find(who),
      },
      new SessionTokens(secret, 'panel', whoSchema),
      clock,
      logger.for(PostgresPanelAccess.name),
    );
  }

  signIn(request: SignInRequest): Promise<SignInOutcome> {
    return this.access.signIn(request);
  }

  sessionOf(token: string): Promise<StaffSession | null> {
    return this.access.sessionOf(token);
  }

  private async findByUsername(username: string): Promise<Account<Who, StaffSession> | null> {
    const found = await this.database.findStaffUserByUsername(username);
    // It looks for nobody when there is no account: the same work, so the same time.
    return this.find(found ?? { restaurantId: randomUUID(), staffUserId: randomUUID() });
  }

  private async find(who: Who): Promise<Account<Who, StaffSession> | null> {
    const { restaurantId, staffUserId } = who;
    const row = await this.database.withRestaurant(restaurantId, ({ tx }) =>
      tx.staffUser.findFirst({
        where: { restaurantId, id: staffUserId, active: true },
        select: {
          name: true,
          role: true,
          passwordHash: true,
          restaurant: { select: { name: true } },
        },
      }),
    );
    return (
      row && {
        who: { restaurantId, staffUserId },
        session: {
          restaurantId,
          staffUserId,
          name: row.name,
          role: row.role,
          restaurantName: row.restaurant.name,
        },
        passwordHash: row.passwordHash,
      }
    );
  }
}
