import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { type PanelApp, startPanelApp } from '../../../test/support/panel/panel-app.js';
import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { SIGN_IN_ATTEMPTS_LIMIT } from '../../platform/config/limits.js';
import type { StaffSession } from './panel-access.js';
import { SessionController, SignInController } from './session.controller.js';

const ACCOUNT = { username: 'ana', password: 'una clave larga' };

describe('routes of the session', () => {
  let app: PanelApp;
  let staff: StaffSession;

  const start = async (NODE_ENV: AppConfig['NODE_ENV']) => {
    app = await startPanelApp({
      controllers: [SignInController, SessionController],
      providers: [{ provide: APP_CONFIG, useValue: { NODE_ENV } }],
    });
    staff = app.access.add({ ...ACCOUNT, name: 'Ana', restaurantName: 'La Prueba' });
  };

  beforeEach(() => start('development'));

  afterEach(() => app.close());

  const signIn = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${app.url}/api/panel/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  const cookieIn = (response: Response) => response.headers.get('set-cookie') ?? '';

  it('F-13: opens a session, says who it is and keeps the token away from the page', async () => {
    const response = await signIn(ACCOUNT);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      staffUserId: staff.staffUserId,
      name: 'Ana',
      role: 'staff',
      restaurantName: 'La Prueba',
    });
    const cookie = cookieIn(response);
    expect(cookie).toMatch(/^closy_session=[\w.-]+; /);
    expect(cookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=43200',
      'Path=/api/panel',
      'SameSite=Strict',
    ]);

    const mine = await app.request('session', { cookie: cookie.split(';')[0] ?? '' });
    expect(mine).toMatchObject({ status: 200, body: { name: 'Ana', restaurantName: 'La Prueba' } });
    expect(mine.body).not.toHaveProperty('restaurantId');
  });

  it('only sends the cookie over HTTPS in production', async () => {
    await app.close();
    await start('production');

    expect(cookieIn(await signIn(ACCOUNT)).split('; ')).toContain('Secure');
  });

  it('gives no cookie to a wrong password, and does not say what was wrong', async () => {
    const wrong = await signIn({ ...ACCOUNT, password: 'otra' });
    const unknown = await signIn({ ...ACCOUNT, username: 'luis' });

    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(await wrong.json()).toEqual(await unknown.json());
    expect(cookieIn(wrong)).toBe('');
  });

  it('refuses what is not a sign-in, without repeating the password', async () => {
    const response = await signIn({ username: '', password: 'una clave larga' });

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('una clave larga');
    expect((await signIn({ ...ACCOUNT, password: 'x'.repeat(1_000) })).status).toBe(400);
  });

  it('makes whoever keeps failing wait', async () => {
    for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
      await signIn({ ...ACCOUNT, password: 'otra' });
    }

    expect((await signIn(ACCOUNT)).status).toBe(429);
  });

  it('behind the proxy, one place that fails does not lock out the others', async () => {
    await app.close();
    await start('production');
    const from = (address: string, password = ACCOUNT.password) =>
      signIn({ ...ACCOUNT, password }, { 'x-real-ip': address });
    for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
      await from('192.0.2.1', 'otra');
    }

    expect((await from('192.0.2.1')).status).toBe(429);
    expect((await from('192.0.2.2')).status).toBe(200);
  });

  it('without a proxy, nobody chooses where they come from', async () => {
    for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
      await signIn(
        { ...ACCOUNT, password: 'otra' },
        { 'x-real-ip': `192.0.2.${attempt.toString()}` },
      );
    }

    expect((await signIn(ACCOUNT, { 'x-real-ip': '192.0.2.99' })).status).toBe(429);
  });

  it('signs out by removing the same cookie', async () => {
    const left = await app.request('session', { as: staff, method: 'DELETE' });

    expect(left.status).toBe(204);
    expect(left.headers.get('set-cookie')).toMatch(
      /^closy_session=; Max-Age=0; Path=\/api\/panel;/,
    );
    expect((await app.request('session', { method: 'DELETE' })).status).toBe(401);
  });
});
