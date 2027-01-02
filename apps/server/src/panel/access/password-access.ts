import type { Clock } from '../../platform/clock/clock.js';
import { PANEL_SESSION_MS, SIGN_IN_ATTEMPTS_LIMIT } from '../../platform/config/limits.js';
import type { AppLogger } from '../../platform/logging/app-logger.js';
import { isPassword } from './passwords.js';
import type { SessionTokens } from './session-tokens.js';
import { SignInAttempts } from './sign-in-attempts.js';
import { normalizeUsername } from './username.js';

export interface SignInRequest {
  /** As they wrote it: capitals and spaces around do not matter. */
  username: string;
  password: string;
  /** Where it comes from, such as its IP: nobody can lock out a person from another place. */
  origin: string;
}

export type SignInResult<Session> =
  /**
   * The token goes in the cookie of the session, and nowhere else. Only with letters, digits, `-`,
   * `_` and `.`: the guard reads it as it comes, without decoding it.
   */
  | { outcome: 'signed_in'; token: string; session: Session }
  /** The same for a wrong password, an unknown username and an inactive account. */
  | { outcome: 'rejected' }
  /** After `SIGN_IN_ATTEMPTS_LIMIT`, not even the right password is looked at. */
  | { outcome: 'too_many_attempts' };

export interface Account<Who, Session> {
  /** What finds it again, from its token. */
  who: Who;
  session: Session;
  passwordHash: string;
}

/** Where the accounts are. Only the active ones exist. */
export interface Accounts<Who, Session> {
  /** It takes the same whether it exists or not. The username comes as it is stored. */
  findByUsername(username: string): Promise<Account<Who, Session> | null>;
  find(who: Who): Promise<Account<Who, Session> | null>;
}

/** Username, password and a signed session, the same for the restaurants and for the service. */
export class PasswordAccess<Who extends object, Session> {
  private readonly attempts: SignInAttempts;

  constructor(
    private readonly accounts: Accounts<Who, Session>,
    private readonly tokens: SessionTokens<Who>,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {
    this.attempts = new SignInAttempts(clock);
  }

  async signIn({ username, password, origin }: SignInRequest): Promise<SignInResult<Session>> {
    const wanted = normalizeUsername(username);
    const key = JSON.stringify([wanted, origin]);
    const attempt = this.attempts.begin(key);
    if (attempt === null) {
      return { outcome: 'too_many_attempts' };
    }
    let account: Account<Who, Session> | null;
    let isRight: boolean;
    try {
      account = await this.accounts.findByUsername(wanted);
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
    const { who, session, passwordHash } = account;
    const signedInAt = this.clock.now().getTime();
    return {
      outcome: 'signed_in',
      token: this.tokens.issue({ who, signedInAt, passwordHash }),
      session,
    };
  }

  async sessionOf(token: string): Promise<Session | null> {
    const opened = this.tokens.read(token);
    if (!opened || this.clock.now().getTime() - opened.signedInAt >= PANEL_SESSION_MS) {
      return null;
    }
    const account = await this.accounts.find(opened.who);
    return account && this.tokens.isFrom(opened, account.passwordHash) ? account.session : null;
  }
}
