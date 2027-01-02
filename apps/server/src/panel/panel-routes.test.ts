import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { recordingLogger } from '../../test/support/recording-logger.js';
import { ApiModule } from '../api.module.js';
import { FakeClock } from '../platform/clock/fake-clock.js';
import type { AppConfig } from '../platform/config/app-config.js';
import { DatabaseModule } from '../platform/database/database.module.js';
import { PlatformModule } from '../platform/platform.module.js';

interface Route {
  method: string;
  path: string;
}

/** The whole `api`, so that a route of any screen is here without adding it. */
describe('routes of the panel and of the administration', () => {
  let app: NestExpressApplication;
  let routes: Route[];

  beforeAll(async () => {
    const config = { NODE_ENV: 'test', PORT: 3_000, LOG_LEVEL: 'info' } satisfies AppConfig;
    const module = await Test.createTestingModule({
      imports: [
        ApiModule,
        PlatformModule.with({
          config,
          clock: new FakeClock('2026-12-28T00:30:00Z'),
          logger: recordingLogger().logger,
        }),
        DatabaseModule.forUrl(undefined),
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
    await app.listen(0, '127.0.0.1');
    const { router } = app.getHttpAdapter().getInstance() as {
      router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
    };
    routes = router.stack.flatMap(({ route }) =>
      route?.path.startsWith('/api/')
        ? Object.keys(route.methods).map((method) => ({
            method: method.toUpperCase(),
            path: route.path,
          }))
        : [],
    );
  });

  afterAll(async () => {
    await app.close();
  });

  const isSignIn = ({ method, path }: Route) =>
    method === 'POST' && ['/api/panel/session', '/api/admin/session'].includes(path);

  it('are all under the address of one of the two', () => {
    expect(routes).toContainEqual({ method: 'POST', path: '/api/panel/session' });
    expect(routes).toContainEqual({ method: 'GET', path: '/api/panel/live' });
    expect(routes).toContainEqual({ method: 'GET', path: '/api/admin/session' });
    expect(routes.filter(({ path }) => !/^\/api\/(panel|admin)\//.test(path))).toEqual([]);
  });

  it('let nobody in without a session, except to sign in', async () => {
    const url = await app.getUrl();
    const closed = routes.filter((route) => !isSignIn(route));
    expect(closed.length).toBeGreaterThanOrEqual(3);

    for (const { method, path } of closed) {
      for (const headers of [{}, { cookie: 'closy_session=x.y; closy_admin_session=x.y' }]) {
        const response = await fetch(url + path, { method, headers });
        expect({ method, path, status: response.status }).toEqual({ method, path, status: 401 });
      }
    }
  });
});
