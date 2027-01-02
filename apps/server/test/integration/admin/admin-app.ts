import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { AdminAccounts } from '../../../src/admin/access/admin-accounts.js';
import { ApiModule } from '../../../src/api.module.js';
import type { Clock } from '../../../src/platform/clock/clock.js';
import type { AppConfig } from '../../../src/platform/config/app-config.js';
import { DatabaseModule } from '../../../src/platform/database/database.module.js';
import { PlatformModule } from '../../../src/platform/platform.module.js';
import { configureHttp, HTTP_OPTIONS } from '../../../src/platform/process/http-app.js';
import { recordingLogger } from '../../support/recording-logger.js';
import type { TestDatabase } from '../support/test-database.js';

/** The whole `api` on Postgres, with the routes of the panel next to the ones of the service. */
export async function startApi(db: TestDatabase, clock: Clock) {
  const config = {
    NODE_ENV: 'test',
    PORT: 3_000,
    LOG_LEVEL: 'info',
    SESSION_SECRET: 'un secreto de prueba',
  } satisfies AppConfig;
  const module = await Test.createTestingModule({
    imports: [
      ApiModule,
      PlatformModule.with({ config, clock, logger: recordingLogger().logger }),
      DatabaseModule.forUrl(db.appUrl),
    ],
  }).compile();
  const app = module.createNestApplication<NestExpressApplication>({
    ...HTTP_OPTIONS,
    logger: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  const accounts = new AdminAccounts(db.ownerUrl);

  const get = async (path: string, cookie = '') => {
    const response = await fetch(`${url}/api/${path}`, { headers: { cookie } });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: text === '' ? null : (JSON.parse(text) as unknown),
    };
  };
  const signIn = (area: 'panel' | 'admin', username: string, password: string) =>
    fetch(`${url}/api/${area}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  return {
    ...{ url, accounts, get, signIn },
    close: async () => {
      await app.close();
      await accounts.close();
    },
  };
}

export type Api = Awaited<ReturnType<typeof startApi>>;

/** What the browser would send back: only the name and the token. */
export const cookieIn = (response: Response): string =>
  (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

/** The cookie of somebody new who may use the administration. */
export async function newAdmin({ accounts, signIn }: Api, username = 'proveedor'): Promise<string> {
  const created = await accounts.create(username, 'Proveedor de prueba');
  const password = 'password' in created ? created.password : undefined;
  return cookieIn(await signIn('admin', username, password ?? ''));
}
