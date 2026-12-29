import { expect, type Page, test as base } from '@playwright/test';

import { StaffAccounts } from '../../../server/src/panel/access/staff-accounts.js';
import type { PanelAlert } from '../../../server/src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../server/src/platform/alerts/postgres-panel-alerts.js';
import { createRestaurant } from '../../../server/test/integration/support/fixtures.js';
import {
  createTestDatabase,
  type TestDatabase,
} from '../../../server/test/integration/support/test-database.js';
import { ApiProcess } from './api-process.js';

export { expect };

export interface Staff {
  name: string;
  username: string;
  password: string;
}

/** A new one for each test. What the test needs in it is written with `db`. */
export interface Restaurant {
  restaurantId: string;
  /** Another person who can sign in, besides `staff`. */
  addStaff: (name: string) => Promise<Staff>;
  /** They cannot work anymore, not even with the session they have open. */
  deactivate: (staff: Staff) => Promise<void>;
  /** With another password, which also lets them back in. */
  changePassword: (staff: Staff) => Promise<Staff>;
  /** What a module does when something changes, in its own transaction. */
  publish: (alert: PanelAlert) => Promise<void>;
}

interface TestFixtures {
  restaurant: Restaurant;
  staff: Staff;
  /** Running when each test starts, even if the one before stopped it. */
  api: ApiProcess;
  /** What the browser refused because of the CSP. Every test fails if something is left here. */
  blocked: string[];
}

interface WorkerFixtures {
  db: TestDatabase;
  accounts: StaffAccounts;
  workerApi: ApiProcess;
}

/** The panel in a browser, against the compiled `api` and a real Postgres. */
export const test = base.extend<TestFixtures, WorkerFixtures>({
  db: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from the pattern.
    async ({}, use) => {
      const db = await createTestDatabase();
      await use(db);
      await db.drop();
    },
    { scope: 'worker' },
  ],
  accounts: [
    async ({ db }, use) => {
      const accounts = new StaffAccounts(db.ownerUrl);
      await use(accounts);
      await accounts.close();
    },
    { scope: 'worker' },
  ],
  workerApi: [
    async ({ db }, use) => {
      const api = await ApiProcess.start(db.appUrl);
      await use(api);
      await api.stop();
    },
    { scope: 'worker' },
  ],
  api: async ({ workerApi }, use) => {
    await workerApi.start();
    await use(workerApi);
  },
  blocked: [
    async ({ context }, use) => {
      const blocked: string[] = [];
      context.on('console', (message) => {
        if (message.text().includes('Content Security Policy')) {
          blocked.push(message.text());
        }
      });
      await use(blocked);
      expect(blocked, 'La CSP bloqueó algo que el panel necesita').toEqual([]);
    },
    { auto: true },
  ],
  baseURL: async ({ api }, use) => {
    await use(api.url);
  },
  restaurant: async ({ db, accounts }, use) => {
    const { restaurantId, phoneNumberId } = await createRestaurant(db.owner);
    let people = 0;
    await use({
      restaurantId,
      addStaff: async (name) => {
        people += 1;
        const username = `persona${people.toString()}-${restaurantId.slice(0, 8)}`;
        const created = await accounts.create({ phoneNumberId, username, name });
        return { name, username, password: passwordOf(created) };
      },
      deactivate: async ({ username }) => {
        const { outcome } = await accounts.deactivate({ phoneNumberId, username });
        if (outcome !== 'done') {
          throw new Error(`No se desactivó el acceso: ${outcome}`);
        }
      },
      changePassword: async (staff) => {
        const changed = await accounts.changePassword({
          phoneNumberId,
          username: staff.username,
        });
        return { ...staff, password: passwordOf(changed) };
      },
      publish: async (alert) => {
        await db.database.withRestaurant(restaurantId, (context) =>
          new PostgresPanelAlerts().publish(context, alert),
        );
      },
    });
  },
  staff: async ({ restaurant }, use) => {
    await use(await restaurant.addStaff('Ana Encargada'));
  },
});

/** Opens the panel and signs in, as a person does. */
export async function signIn(page: Page, { name, username, password }: Staff): Promise<void> {
  await page.goto('/');
  await sendSignIn(page, { username, password });
  await page.getByText(name, { exact: true }).waitFor();
}

/** Only the form, for when the answer may be no. */
export async function sendSignIn(
  page: Page,
  { username, password }: Pick<Staff, 'username' | 'password'>,
): Promise<void> {
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Clave', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

type Outcome = Awaited<ReturnType<StaffAccounts['create']>>;

function passwordOf(result: Outcome): string {
  if (result.outcome !== 'done' || result.password === undefined) {
    throw new Error(`No se preparó el acceso: ${result.outcome}`);
  }
  return result.password;
}
