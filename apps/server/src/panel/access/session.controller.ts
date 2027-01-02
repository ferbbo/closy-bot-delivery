import type { IncomingMessage, ServerResponse } from 'node:http';

import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import type { StaffView } from '../api/session.js';
import { PANEL_API, PanelController } from '../http/panel-controller.js';
import { ValidPipe } from '../http/valid-pipe.js';
import { PanelAccess, type StaffSession } from './panel-access.js';
import {
  type Credentials,
  credentialsSchema,
  forgetSession,
  type SessionCookie,
  SignInDesk,
} from './session-http.js';
import { CurrentStaff, SESSION_COOKIE } from './staff-guard.js';

const COOKIE: SessionCookie = { name: SESSION_COOKIE, path: PANEL_API };

/** The only route of the panel for whoever has no session yet. */
@Controller(`${PANEL_API}/session`)
export class SignInController {
  private readonly desk: SignInDesk<StaffSession>;

  constructor(access: PanelAccess, @Inject(APP_CONFIG) { NODE_ENV }: AppConfig) {
    this.desk = new SignInDesk(access, COOKIE, NODE_ENV === 'production');
  }

  @Post()
  @HttpCode(200)
  async signIn(
    @Body(new ValidPipe(credentialsSchema)) credentials: Credentials,
    @Req() request: IncomingMessage,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<StaffView> {
    return viewOf(await this.desk.signIn(credentials, request, response));
  }
}

@PanelController('session')
export class SessionController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  who(@CurrentStaff() staff: StaffSession): StaffView {
    return viewOf(staff);
  }

  @Delete()
  @HttpCode(204)
  signOut(@Res({ passthrough: true }) response: ServerResponse): void {
    forgetSession(response, COOKIE, this.config.NODE_ENV === 'production');
  }
}

function viewOf({ staffUserId, name, role, restaurantName }: StaffSession): StaffView {
  return { staffUserId, name, role, restaurantName };
}
