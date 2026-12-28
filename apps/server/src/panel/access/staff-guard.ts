import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { SafeError } from '../../platform/logging/safe-error.js';
import { PanelAccess, type StaffSession } from './panel-access.js';

export const SESSION_COOKIE = 'closy_session';

const sessions = new WeakMap<IncomingMessage, StaffSession>();

/** Lets in only who has a session, and remembers whose request it is. `PanelController` puts it. */
@Injectable()
export class StaffGuard implements CanActivate {
  constructor(private readonly access: PanelAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    // Everything in the panel is about customers: no browser or proxy keeps a copy.
    http.getResponse<ServerResponse>().setHeader('cache-control', 'no-store');
    const request = http.getRequest<IncomingMessage>();
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    const session = token === undefined ? null : await this.access.sessionOf(token);
    if (!session) {
      throw new UnauthorizedException();
    }
    sessions.set(request, session);
    return true;
  }
}

/** The `StaffSession` of the request, for a parameter of a route of a `PanelController`. */
export const CurrentStaff = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  staffOf(context.switchToHttp().getRequest<IncomingMessage>()),
);

/** It fails where there is no guard: a route never works without knowing whose it is. */
export function staffOf(request: IncomingMessage): StaffSession {
  const session = sessions.get(request);
  if (!session) {
    throw new SafeError('Una ruta del panel pide el encargado sin StaffGuard');
  }
  return session;
}

function readCookie(header: string | undefined, name: string): string | undefined {
  const prefix = `${name}=`;
  const found = header
    ?.split(';')
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(prefix));
  return found?.slice(prefix.length);
}
