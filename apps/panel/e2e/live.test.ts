import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { build, type Rolldown } from 'vite';

import type { PanelAlert } from '../../server/src/platform/alerts/panel-alerts.js';
import type { LiveEvent } from '../src/api.js';
import type * as Live from '../src/shell/live.js';
import { expect, signIn, test } from './support/panel-test.js';

test('T-30: what was missed during a cut is read again when the panel reconnects', async ({
  page,
  api,
  restaurant,
  staff,
}) => {
  await signIn(page, staff);
  const events = await listen(page);
  // The one of subscribing and the one of connecting: only after it do the alerts arrive.
  await expect.poll(() => events).toEqual([{ kind: 'resync' }, { kind: 'resync' }]);
  const seen = orderChanged();
  await restaurant.publish(seen);
  await expect.poll(() => events).toContainEqual({ kind: 'alert', alert: seen });

  await api.stop();
  events.length = 0;
  await restaurant.publish(orderChanged());
  await api.start();

  await expect.poll(() => events, { timeout: 15_000 }).toEqual([{ kind: 'resync' }]);
  const next = orderChanged();
  await restaurant.publish(next);
  await expect.poll(() => events).toEqual([{ kind: 'resync' }, { kind: 'alert', alert: next }]);
});

test('T-30: the panel says that nothing new arrives, until it does', async ({
  page,
  api,
  staff,
}) => {
  await signIn(page, staff);
  const notice = page.getByRole('alert').filter({ hasText: 'no está recibiendo lo nuevo' });
  await expect(notice).toBeHidden();

  await api.stop();
  await expect(notice).toBeVisible({ timeout: 15_000 });

  await api.start();
  await expect(notice).toBeHidden({ timeout: 15_000 });
  await expect(page.getByText(staff.name, { exact: true })).toBeVisible();
});

test('T-30: a connection that says nothing is replaced', async ({ page, staff }) => {
  await page.clock.install();
  let connections = 0;
  await page.route('**/api/panel/live', async (route) => {
    connections += 1;
    if (connections > 1) {
      await route.continue();
    }
    // The first one stays open and never gets an answer.
  });
  await signIn(page, staff);
  const notice = page.getByRole('alert').filter({ hasText: 'no está recibiendo lo nuevo' });
  await expect.poll(() => connections).toBe(1);

  await page.clock.fastForward(30_000);
  await expect(notice).toBeVisible();
  expect(connections).toBe(1);

  await page.clock.fastForward(10_000);
  await expect(notice).toBeHidden();
  expect(connections).toBe(2);
});

function orderChanged(): PanelAlert {
  return { kind: 'order_changed', orderId: randomUUID() };
}

/**
 * What a screen receives. It listens with the code of the shell, in the page and against the `api`,
 * because the screens do not listen yet.
 */
async function listen(page: Page): Promise<LiveEvent[]> {
  const path = '/live-under-test.js';
  const [output] = (await build({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'src/shell/live.ts', formats: ['es'] } },
  })) as Rolldown.RolldownOutput[];
  await page.route(`**${path}`, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: output?.output[0].code ?? '' }),
  );

  const events: LiveEvent[] = [];
  await page.exposeFunction('onLiveEvent', (event: LiveEvent) => {
    events.push(event);
  });
  await page.evaluate(async (module) => {
    const { openLive } = (await import(/* @vite-ignore */ module)) as typeof Live;
    const { onLiveEvent } = window as unknown as { onLiveEvent: (event: LiveEvent) => void };
    openLive({
      checkSession: () => fetch('/api/panel/session'),
      onConnection: () => undefined,
    }).subscribe(onLiveEvent);
  }, path);
  return events;
}
