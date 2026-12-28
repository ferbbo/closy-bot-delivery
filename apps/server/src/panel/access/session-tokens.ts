import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

const payloadSchema = z.object({
  staffUserId: z.guid(),
  restaurantId: z.guid(),
  signedInAt: z.number(),
  password: z.string(),
});

type Payload = z.infer<typeof payloadSchema>;

/**
 * What the cookie of the session carries: who signed in and when, signed with SESSION_SECRET. There
 * is no table of sessions. Anyone who has the cookie can read it, so it says nothing secret.
 */
export class SessionTokens {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = scryptSync(secret, 'closy:panel-session', 32);
  }

  issue({ passwordHash, ...person }: Omit<Payload, 'password'> & { passwordHash: string }): string {
    const payload: Payload = { ...person, password: this.markOf(passwordHash) };
    const text = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${text}.${this.sign('token', text)}`;
  }

  /** Null if we did not sign it. Whoever asks still has to look at its time and its account. */
  read(token: string): Payload | null {
    const [text = '', signature = '', ...rest] = token.split('.');
    if (rest.length > 0 || !isSame(signature, this.sign('token', text))) {
      return null;
    }
    return payloadSchema.parse(JSON.parse(Buffer.from(text, 'base64url').toString()));
  }

  /** Whether the password is still the one of when the session was opened. */
  isFrom({ password }: Payload, passwordHash: string): boolean {
    return isSame(password, this.markOf(passwordHash));
  }

  private markOf(passwordHash: string): string {
    return this.sign('password', passwordHash);
  }

  private sign(purpose: 'token' | 'password', text: string): string {
    return createHmac('sha256', this.key).update(`${purpose}:${text}`).digest('base64url');
  }
}

/** As text: decoding first would admit other ways of writing the same signature. */
function isSame(one: string, other: string): boolean {
  const [first, second] = [Buffer.from(one), Buffer.from(other)];
  return first.length === second.length && timingSafeEqual(first, second);
}
