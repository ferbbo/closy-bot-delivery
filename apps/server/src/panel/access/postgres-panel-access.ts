import { randomUUID } from 'node:crypto';

import type { Clock } from '../../platform/clock/clock.js';
import { PANEL_SESSION_MS, SIGN_IN_ATTEMPTS_LIMIT } from '../../platform/config/limits.js';
import type { Database } from '../../platform/database/database.js';
import type { AppLogger } from '../../platform/logging/app-logger.js';
import {
  PanelAccess,
  type SignInOutcome,
  type SignInRequest,
  type StaffSession,
} from './panel-access.js';
import { isPassword } from './passwords.js';
import { SessionTokens } from './session-tokens.js';
import { SignInAttempts } from './sign-in-attempts.js';
import { normalizeUsername } from './username.js';

interface Account {
  session: StaffSession;
  passwordHash: string;
}

export class PostgresPanelAccess extends PanelAccess {
  private readonly logger: AppLogger;
  private readonly tokens: SessionTokens;
  private readonly attempts: SignInAttempts;

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    secret: string,
    logger: AppLogger,
  ) {
    super();
    this.logger = logger.for(PostgresPanelAccess.name);
    this.tokens = new SessionTokens(secret);
    this.attempts = new SignInAttempts(clock);
  }

  async signIn({ username, password, origin }: SignInRequest): Promise<SignInOutcome> {
    const wanted = normalizeUsername(username);
    const key = JSON.stringify([wanted, origin]);
    const attempt = this.attempts.begin(key);
    if (attempt === null) {
      return { outcome: 'too_many_attempts' };
    }
    let account: Account | null;
    let isRight: boolean;
    try {
      account = await this.findByUsername(wanted);
      isRight = await isPassword(password, account?.passwordHash ?? null);
    } catch (error) {
      this.attempts.undo(key);
      throw error;
    }
    if (account === null || !isRight) {
      if (attempt === SIGN_IN_ATTEMPTS_LIMIT) {
        this.logger.warn('Demasiadas claves equivocadas seguidas: ese usuario debe esperar');
      }
      return { outcome: 'rejected' };
    }
    this.attempts.succeeded(key);
    const { session, passwordHash } = account;
    const token = this.tokens.issue({
      staffUserId: session.staffUserId,
      restaurantId: session.restaurantId,
      signedInAt: this.clock.now().getTime(),
      passwordHash,
    });
    return { outcome: 'signed_in', token, session };
  }

  async sessionOf(token: string): Promise<StaffSession | null> {
    const opened = this.tokens.read(token);
    if (!opened || this.clock.now().getTime() - opened.signedInAt >= PANEL_SESSION_MS) {
      return null;
    }
    const account = await this.findActive(opened);
    return account && this.tokens.isFrom(opened, account.passwordHash) ? account.session : null;
  }

  private async findByUsername(username: string): Promise<Account | null> {
    const found = await this.database.findStaffUserByUsername(username);
    // It looks for nobody when there is no account: the same work, so the same time.
    return this.findActive(found ?? { restaurantId: randomUUID(), staffUserId: randomUUID() });
  }

  private async findActive({
    restaurantId,
    staffUserId,
  }: {
    restaurantId: string;
    staffUserId: string;
  }): Promise<Account | null> {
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
