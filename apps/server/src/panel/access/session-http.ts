import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';

import { PANEL_SESSION_MS } from '../../platform/config/limits.js';
import type { SignInRequest, SignInResult } from './password-access.js';
import { requestOrigin } from './request-origin.js';

// Long enough for any real one, and short enough to cost nothing.
export const credentialsSchema = z.object({
  // Postgres refuses a text with a null character, and that would look like a failure of ours.
  username: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\0]*$/),
  password: z.string().min(1).max(200),
});

export type Credentials = z.infer<typeof credentialsSchema>;

/** Sign-ins attended at the same time. Many more than people work in a restaurant. */
export const SIGN_INS_AT_ONCE = 40;

/** Where the browser keeps a session, and the only addresses that it sends it to. */
export interface SessionCookie {
  name: string;
  path: string;
}

/** Turns a username and a password into the cookie of a session. Each controller has its own. */
export class SignInDesk<Session> {
  private attending = 0;

  constructor(
    private readonly access: { signIn(request: SignInRequest): Promise<SignInResult<Session>> },
    private readonly cookie: SessionCookie,
    private readonly isProduction: boolean,
  ) {}

  async signIn(
    credentials: Credentials,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<Session> {
    response.setHeader('cache-control', 'no-store');
    // A form of another site could sign somebody in without them knowing. It cannot send JSON.
    if (!request.headers['content-type']?.startsWith('application/json')) {
      throw new UnsupportedMediaTypeException();
    }
    if (this.attending >= SIGN_INS_AT_ONCE) {
      throw new ServiceUnavailableException();
    }
    this.attending += 1;
    try {
      return await this.attend(credentials, request, response);
    } finally {
      this.attending -= 1;
    }
  }

  private async attend(
    credentials: Credentials,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<Session> {
    const origin = requestOrigin(request, { isBehindProxy: this.isProduction });
    const result = await this.access.signIn({ ...credentials, origin });
    switch (result.outcome) {
      case 'signed_in':
        response.setHeader(
          'set-cookie',
          written(this.cookie, result.token, PANEL_SESSION_MS / 1_000, this.isProduction),
        );
        return result.session;
      case 'rejected':
        throw new UnauthorizedException({ code: result.outcome });
      case 'too_many_attempts':
        throw new HttpException({ code: result.outcome }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}

/** The browser forgets it. The session itself only ends with its time, or with the password. */
export function forgetSession(
  response: ServerResponse,
  cookie: SessionCookie,
  isProduction: boolean,
): void {
  response.setHeader('set-cookie', written(cookie, '', 0, isProduction));
}

export function tokenIn(
  request: IncomingMessage,
  { name }: Pick<SessionCookie, 'name'>,
): string | undefined {
  const prefix = `${name}=`;
  const found = request.headers.cookie
    ?.split(';')
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(prefix));
  return found?.slice(prefix.length);
}

/** `Strict`, so that no other site can use the session of whoever visits it. */
function written(
  { name, path }: SessionCookie,
  token: string,
  maxAgeSeconds: number,
  isSecure: boolean,
): string {
  return [
    `${name}=${token}`,
    `Max-Age=${maxAgeSeconds.toString()}`,
    `Path=/${path}`,
    'HttpOnly',
    'SameSite=Strict',
    ...(isSecure ? ['Secure'] : []),
  ].join('; ');
}
