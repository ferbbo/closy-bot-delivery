import type { Clock } from '../../platform/clock/clock.js';
import { SIGN_IN_ATTEMPTS_LIMIT, SIGN_IN_PAUSE_MS } from '../../platform/config/limits.js';

/** So that whoever tries many usernames does not fill the memory. */
const REMEMBERED_LIMIT = 10_000;

/**
 * Wrong passwords in a row, by username and place. In memory: there is a single `api`, and starting
 * it again only forgives (D-150).
 */
export class SignInAttempts {
  /** From the oldest attempt to the newest. */
  private readonly attempts = new Map<string, { count: number; last: number }>();

  constructor(private readonly clock: Clock) {}

  /**
   * Which attempt it is, or null if they have to wait. It counts as wrong from the start: otherwise a hundred at once
   * would all get in before the first one fails.
   */
  begin(key: string): number | null {
    this.forgetOld();
    const count = this.attempts.get(key)?.count ?? 0;
    if (count >= SIGN_IN_ATTEMPTS_LIMIT) {
      return null;
    }
    this.attempts.delete(key);
    this.attempts.set(key, { count: count + 1, last: this.clock.now().getTime() });
    return count + 1;
  }

  succeeded(key: string): void {
    this.attempts.delete(key);
  }

  /** Nobody knows if it was right: the database did not answer. */
  undo(key: string): void {
    const attempt = this.attempts.get(key);
    if (attempt) {
      attempt.count -= 1;
    }
  }

  private forgetOld(): void {
    const now = this.clock.now().getTime();
    for (const [key, { last }] of this.attempts) {
      if (now - last < SIGN_IN_PAUSE_MS && this.attempts.size < REMEMBERED_LIMIT) {
        return;
      }
      this.attempts.delete(key);
    }
  }
}
