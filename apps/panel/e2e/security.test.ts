import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { expect, test } from './support/panel-test.js';

test('no other site can show the panel inside', async ({ page, baseURL, blocked }) => {
  const other = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<h1>Otro sitio</h1><iframe src="${baseURL ?? ''}"></iframe>`);
  }).listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address() as AddressInfo;
  try {
    await page.goto(`http://127.0.0.1:${port.toString()}`);

    await expect(page.getByRole('heading', { name: 'Otro sitio' })).toBeVisible();
    await expect.poll(() => blocked).toEqual([expect.stringContaining("frame-ancestors 'none'")]);
    // This one was on purpose.
    blocked.length = 0;
    await expect(page.frameLocator('iframe').getByLabel('Usuario')).toHaveCount(0);
  } finally {
    other.closeAllConnections();
    other.close();
  }
});

test('code written into the page does not run', async ({ page, blocked }) => {
  await page.goto('/');

  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = "document.title = 'robado'";
    document.body.append(script);
  });

  await expect(page).toHaveTitle('Closy Delivery');
  await expect.poll(() => blocked).toHaveLength(1);
  // This one was on purpose.
  blocked.length = 0;
});
