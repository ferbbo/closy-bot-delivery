import type { StaffView } from '../api/session.js';
import type { SignInRequest, SignInResult } from './password-access.js';

/** Who makes a request, and the only place where its restaurant comes from (rule 10). */
export interface StaffSession extends StaffView {
  restaurantId: string;
}

export type SignInOutcome = SignInResult<StaffSession>;
export type { SignInRequest };

/** Who may use the panel (F-13). It opens its own transactions: there is no restaurant yet. */
export abstract class PanelAccess {
  abstract signIn(request: SignInRequest): Promise<SignInOutcome>;

  /**
   * Null if the token is not ours or if it is older than `PANEL_SESSION_MS`. Also as soon as the
   * account is deactivated or its password changes: it is read from the database each time.
   */
  abstract sessionOf(token: string): Promise<StaffSession | null>;
}
