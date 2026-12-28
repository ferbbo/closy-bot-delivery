import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { PANEL_SESSION_MS } from '../../platform/config/limits.js';
import type { StaffView } from '../api/session.js';
import { PANEL_API, PanelController } from '../http/panel-controller.js';
import { ValidPipe } from '../http/valid-pipe.js';
import { PanelAccess, type StaffSession } from './panel-access.js';
import { requestOrigin } from './request-origin.js';
import { CurrentStaff, SESSION_COOKIE } from './staff-guard.js';

// Long enough for any real one, and short enough to cost nothing.
const signInSchema = z.object({
  // Postgres refuses a text with a null character, and that would look like a failure of ours.
  username: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\0]*$/),
  password: z.string().min(1).max(200),
});

/** Sign-ins attended at the same time. Many more than people work in a restaurant. */
export const SIGN_INS_AT_ONCE = 40;

/** The only route of the panel for whoever has no session yet. */
@Controller(`${PANEL_API}/session`)
export class SignInController {
  private attending = 0;

  constructor(
    private readonly access: PanelAccess,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post()
  @HttpCode(200)
  async signIn(
    @Body(new ValidPipe(signInSchema)) credentials: z.infer<typeof signInSchema>,
    @Req() request: IncomingMessage,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<StaffView> {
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
    credentials: z.infer<typeof signInSchema>,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<StaffView> {
    const isProduction = this.config.NODE_ENV === 'production';
    const origin = requestOrigin(request, { isBehindProxy: isProduction });
    const result = await this.access.signIn({ ...credentials, origin });
    switch (result.outcome) {
      case 'signed_in':
        response.setHeader(
          'set-cookie',
          sessionCookie(result.token, PANEL_SESSION_MS / 1_000, isProduction),
        );
        return viewOf(result.session);
      case 'rejected':
        throw new UnauthorizedException({ code: result.outcome });
      case 'too_many_attempts':
        throw new HttpException({ code: result.outcome }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}

@PanelController('session')
export class SessionController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  who(@CurrentStaff() staff: StaffSession): StaffView {
    return viewOf(staff);
  }

  /** The browser forgets it. The session itself only ends with its time, or with the password. */
  @Delete()
  @HttpCode(204)
  signOut(@Res({ passthrough: true }) response: ServerResponse): void {
    response.setHeader('set-cookie', sessionCookie('', 0, this.config.NODE_ENV === 'production'));
  }
}

function viewOf({ staffUserId, name, role, restaurantName }: StaffSession): StaffView {
  return { staffUserId, name, role, restaurantName };
}

/** `Strict`, so that no other site can use the session of whoever visits it. */
function sessionCookie(token: string, maxAgeSeconds: number, isSecure: boolean): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    `Max-Age=${maxAgeSeconds.toString()}`,
    `Path=/${PANEL_API}`,
    'HttpOnly',
    'SameSite=Strict',
    ...(isSecure ? ['Secure'] : []),
  ].join('; ');
}
