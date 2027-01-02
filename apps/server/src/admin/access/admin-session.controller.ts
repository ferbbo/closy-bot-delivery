import type { IncomingMessage, ServerResponse } from 'node:http';

import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';

import {
  type Credentials,
  credentialsSchema,
  forgetSession,
  SignInDesk,
} from '../../panel/access/session-http.js';
import { ValidPipe } from '../../panel/http/valid-pipe.js';
import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import type { AdminView } from '../api.js';
import { AdminAccess } from './admin-access.js';
import { ADMIN_API, ADMIN_COOKIE, AdminController, adminOf } from './admin-controller.js';

/** The only route of the administration for whoever has no session yet. */
@Controller(`${ADMIN_API}/session`)
export class AdminSignInController {
  private readonly desk: SignInDesk<AdminView>;

  constructor(access: AdminAccess, @Inject(APP_CONFIG) { NODE_ENV }: AppConfig) {
    this.desk = new SignInDesk(access, ADMIN_COOKIE, NODE_ENV === 'production');
  }

  @Post()
  @HttpCode(200)
  signIn(
    @Body(new ValidPipe(credentialsSchema)) credentials: Credentials,
    @Req() request: IncomingMessage,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<AdminView> {
    return this.desk.signIn(credentials, request, response);
  }
}

@AdminController('session')
export class AdminSessionController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  who(@Req() request: IncomingMessage): AdminView {
    return adminOf(request);
  }

  @Delete()
  @HttpCode(204)
  signOut(@Res({ passthrough: true }) response: ServerResponse): void {
    forgetSession(response, ADMIN_COOKIE, this.config.NODE_ENV === 'production');
  }
}
