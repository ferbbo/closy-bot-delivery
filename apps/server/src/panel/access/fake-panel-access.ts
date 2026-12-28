import { randomUUID } from 'node:crypto';

import type { Clock } from '../../platform/clock/clock.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import {
  PANEL_SESSION_MS,
  SIGN_IN_ATTEMPTS_LIMIT,
  SIGN_IN_PAUSE_MS,
} from '../../platform/config/limits.js';
import {
  PanelAccess,
  type SignInOutcome,
  type SignInRequest,
  type StaffSession,
} from './panel-access.js';

interface FakeAccount {
  session: StaffSession;
  username: string;
  password: string;
  active: boolean;
}

/** In memory: it only knows the people that the test adds. */
export class FakePanelAccess extends PanelAccess {
  private readonly accounts: FakeAccount[] = [];
  private readonly tokens = new Map<string, { account: FakeAccount; password: string; at: Date }>();
  private readonly failures = new Map<string, { count: number; last: Date }>();

  constructor(private readonly clock: Clock = new FakeClock('2026-12-28T00:30:00Z')) {
    super();
  }

  add({
    username = `staff-${randomUUID()}`,
    password = 'clave de prueba',
    ...session
  }: Partial<StaffSession> & { username?: string; password?: string } = {}): StaffSession {
    const added: StaffSession = {
      restaurantId: randomUUID(),
      staffUserId: randomUUID(),
      name: 'Encargado de prueba',
      role: 'staff',
      restaurantName: 'Restaurante de prueba',
      ...session,
    };
    this.accounts.push({ session: added, username: normalized(username), password, active: true });
    return { ...added };
  }

  deactivate(staffUserId: string): void {
    this.known(staffUserId).active = false;
  }

  setPassword(staffUserId: string, password: string): void {
    this.known(staffUserId).password = password;
  }

  /** A session without its password, for the tests that start already inside. */
  open(staffUserId: string): string {
    const account = this.known(staffUserId);
    const token = randomUUID();
    this.tokens.set(token, { account, password: account.password, at: this.clock.now() });
    return token;
  }

  signIn({ username, password, origin }: SignInRequest): Promise<SignInOutcome> {
    const wanted = normalized(username);
    const key = JSON.stringify([wanted, origin]);
    const now = this.clock.now();
    const failed = this.failures.get(key);
    const isRecent = failed && now.getTime() - failed.last.getTime() < SIGN_IN_PAUSE_MS;
    const count = isRecent ? failed.count : 0;
    if (count >= SIGN_IN_ATTEMPTS_LIMIT) {
      return Promise.resolve({ outcome: 'too_many_attempts' });
    }
    const account = this.accounts.find((other) => other.username === wanted);
    if (!account?.active || account.password !== password) {
      this.failures.set(key, { count: count + 1, last: now });
      return Promise.resolve({ outcome: 'rejected' });
    }
    this.failures.delete(key);
    const token = this.open(account.session.staffUserId);
    return Promise.resolve({ outcome: 'signed_in', token, session: { ...account.session } });
  }

  sessionOf(token: string): Promise<StaffSession | null> {
    const opened = this.tokens.get(token);
    const isValid =
      opened?.account.active === true &&
      opened.account.password === opened.password &&
      this.clock.now().getTime() - opened.at.getTime() < PANEL_SESSION_MS;
    return Promise.resolve(isValid ? { ...opened.account.session } : null);
  }

  private known(staffUserId: string): FakeAccount {
    const account = this.accounts.find(({ session }) => session.staffUserId === staffUserId);
    if (!account) {
      throw new Error('La versión falsa no tiene ese acceso: agrégalo con add()');
    }
    return account;
  }
}

function normalized(username: string): string {
  return username.trim().toLowerCase();
}
