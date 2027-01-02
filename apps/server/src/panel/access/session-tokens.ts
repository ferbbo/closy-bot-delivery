import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

const stampSchema = z.object({ signedInAt: z.number(), password: z.string() });

type Stamp = z.infer<typeof stampSchema>;

/**
 * What the cookie of the session carries: who signed in and when, signed with SESSION_SECRET. There
 * is no table of sessions. Anyone who has the cookie can read it, so it says nothing secret.
 */
export class SessionTokens<Who extends object> {
  private readonly key: Buffer;

  /** A token of one `audience` is worth nothing in another, although the secret is the same. */
  constructor(
    secret: string,
    audience: 'panel' | 'admin',
    private readonly whoSchema: z.ZodType<Who>,
  ) {
    this.key = scryptSync(secret, `closy:${audience}-session`, 32);
  }

  issue({
    who,
    signedInAt,
    passwordHash,
  }: {
    who: Who;
    signedInAt: number;
    passwordHash: string;
  }): string {
    const stamp: Stamp = { signedInAt, password: this.markOf(passwordHash) };
    const text = Buffer.from(JSON.stringify({ ...who, ...stamp })).toString('base64url');
    return `${text}.${this.sign('token', text)}`;
  }

  /** Null if we did not sign it. Whoever asks still has to look at its time and its account. */
  read(token: string): ({ who: Who } & Stamp) | null {
    const [text = '', signature = '', ...rest] = token.split('.');
    if (rest.length > 0 || !isSame(signature, this.sign('token', text))) {
      return null;
    }
    const payload: unknown = JSON.parse(Buffer.from(text, 'base64url').toString());
    return { who: this.whoSchema.parse(payload), ...stampSchema.parse(payload) };
  }

  /** Whether the password is still the one of when the session was opened. */
  isFrom({ password }: Stamp, passwordHash: string): boolean {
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
