import type { StaffView } from '../api/session.js';

/** Who makes a request, and the only place where its restaurant comes from (rule 10). */
export interface StaffSession extends StaffView {
  restaurantId: string;
}

export interface SignInRequest {
  /** As they wrote it: capitals and spaces around do not matter. */
  username: string;
  password: string;
  /** Where it comes from, such as its IP: nobody can lock out a person from another place. */
  origin: string;
}

export type SignInOutcome =
  /**
   * The token goes in the cookie of the session, and nowhere else. Only with letters, digits, `-`,
   * `_` and `.`: the guard reads it as it comes, without decoding it.
   */
  | { outcome: 'signed_in'; token: string; session: StaffSession }
  /** The same for a wrong password, an unknown username and an inactive account. */
  | { outcome: 'rejected' }
  /** After `SIGN_IN_ATTEMPTS_LIMIT`, not even the right password is looked at. */
  | { outcome: 'too_many_attempts' };

/** Who may use the panel (F-13). It opens its own transactions: there is no restaurant yet. */
export abstract class PanelAccess {
  abstract signIn(request: SignInRequest): Promise<SignInOutcome>;

  /**
   * Null if the token is not ours or if it is older than `PANEL_SESSION_MS`. Also as soon as the
   * account is deactivated or its password changes: it is read from the database each time.
   */
  abstract sessionOf(token: string): Promise<StaffSession | null>;
}
