import type { ModuleMetadata, Provider, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { FakePanelAccess } from '../../../src/panel/access/fake-panel-access.js';
import { PanelAccess, type StaffSession } from '../../../src/panel/access/panel-access.js';
import { SESSION_COOKIE } from '../../../src/panel/access/staff-guard.js';
import { PANEL_API } from '../../../src/panel/http/panel-controller.js';
import type { Clock } from '../../../src/platform/clock/clock.js';
import { Database } from '../../../src/platform/database/database.js';
import { configureHttp, HTTP_OPTIONS } from '../../../src/platform/process/http-app.js';
import { contextWithoutDatabase } from '../restaurant-context.js';

export interface PanelApp {
  access: FakePanelAccess;
  /** For what `request` cannot do, such as reading an answer that never ends. */
  url: string;
  /** The header of a new session of that person. */
  cookieOf: (staff: StaffSession) => string;
  /** Asks for `/api/panel/<path>` as that person, with those cookies or as nobody. */
  request: (
    path: string,
    options?: { as?: StaffSession; cookie?: string; method?: string; body?: unknown },
  ) => Promise<{ status: number; headers: Headers; body: unknown }>;
  close: () => Promise<void>;
}

/** The routes of a screen, over real HTTP. Without a `database`, they only can use fakes. */
export async function startPanelApp({
  controllers,
  providers = [],
  imports = [],
  database,
  clock,
}: {
  controllers: Type[];
  providers?: Provider[];
  imports?: NonNullable<ModuleMetadata['imports']>;
  database?: Database;
  clock?: Clock;
}): Promise<PanelApp> {
  const access = new FakePanelAccess(clock);
  const module = await Test.createTestingModule({
    imports,
    controllers,
    providers: [
      { provide: PanelAccess, useValue: access },
      { provide: Database, useValue: database ?? withoutDatabase },
      ...providers,
    ],
  }).compile();
  const app = module.createNestApplication<NestExpressApplication>({
    ...HTTP_OPTIONS,
    logger: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  const cookieOf = ({ staffUserId }: StaffSession) =>
    `${SESSION_COOKIE}=${access.open(staffUserId)}`;
  return {
    access,
    url,
    cookieOf,
    request: async (path, { as, cookie, method = 'GET', body } = {}) => {
      const sent = as ? cookieOf(as) : cookie;
      const response = await fetch(`${url}/${PANEL_API}/${path}`, {
        method,
        headers: {
          ...(sent !== undefined && { cookie: sent }),
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return {
        status: response.status,
        headers: response.headers,
        body: text === '' ? null : (JSON.parse(text) as unknown),
      };
    },
    close: () => app.close(),
  };
}

const withoutDatabase: Pick<Database, 'withRestaurant'> = {
  withRestaurant: (restaurantId, work) => work(contextWithoutDatabase(restaurantId)),
};
