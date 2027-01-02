import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  applyDecorators,
  type CanActivate,
  Controller,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';

import { type SessionCookie, tokenIn } from '../../panel/access/session-http.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import type { AdminView } from '../api.js';
import { AdminAccess } from './admin-access.js';

/** Every address of the administration starts here. */
export const ADMIN_API = 'api/admin';

/** The browser only sends it to those addresses: the ones of the panel never receive it. */
export const ADMIN_COOKIE: SessionCookie = { name: 'closy_admin_session', path: ADMIN_API };

const sessions = new WeakMap<IncomingMessage, AdminView>();

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly access: AdminAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    http.getResponse<ServerResponse>().setHeader('cache-control', 'no-store');
    const request = http.getRequest<IncomingMessage>();
    const token = tokenIn(request, ADMIN_COOKIE);
    const session = token === undefined ? null : await this.access.sessionOf(token);
    if (!session) {
      throw new UnauthorizedException();
    }
    sessions.set(request, session);
    return true;
  }
}

/** It fails where there is no guard: a route never works without knowing who asks. */
export function adminOf(request: IncomingMessage): AdminView {
  const session = sessions.get(request);
  if (!session) {
    throw new SafeError('Una ruta de la administración pide quién es sin AdminGuard');
  }
  return session;
}

/** A controller of the administration, with its session already checked. */
export function AdminController(path: string): ClassDecorator {
  return applyDecorators(Controller(`${ADMIN_API}/${path}`), UseGuards(AdminGuard));
}
