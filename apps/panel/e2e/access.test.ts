import { expect, sendSignIn, signIn, test } from './support/panel-test.js';

test('F-13: only who has an access gets in, and the page cannot read the session', async ({
  page,
  context,
  staff,
}) => {
  await page.goto('/');
  await sendSignIn(page, { ...staff, password: 'no-es-la-clave' });

  await expect(page.getByRole('alert')).toContainText('no coinciden');
  expect(await context.cookies()).toEqual([]);

  await sendSignIn(page, staff);

  await expect(page.getByText(staff.name, { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  expect(await context.cookies()).toMatchObject([{ httpOnly: true, sameSite: 'Strict' }]);
  expect(await page.evaluate(() => document.cookie)).toBe('');
});

test('F-13: after too many wrong passwords, it says how long to wait', async ({ page, staff }) => {
  await page.goto('/');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const answer = await page.request.post('/api/panel/session', {
      data: { username: staff.username, password: 'no-es-la-clave' },
    });
    expect(answer.status()).toBe(401);
  }

  await sendSignIn(page, staff);

  await expect(page.getByRole('alert')).toContainText('Espera 15 minutos');
});

test('F-13: several people work at once, and one leaving does not end the others', async ({
  page,
  context,
  browser,
  baseURL,
  restaurant,
  staff,
}) => {
  const other = await restaurant.addStaff('Beto Encargado');
  const otherContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const otherPage = await otherContext.newPage();
  await signIn(page, staff);
  await signIn(otherPage, other);

  await page.getByRole('button', { name: 'Salir' }).click();

  await expect(page.getByRole('heading', { name: 'Entra al panel' })).toBeVisible();
  await expect(page.getByText('Tu sesión terminó')).toHaveCount(0);
  expect(await context.cookies()).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Entra al panel' })).toBeVisible();
  await otherPage.reload();
  await expect(otherPage.getByText(other.name, { exact: true })).toBeVisible();
  await otherContext.close();
});

test('reloading keeps the session and the screen', async ({ page, staff }) => {
  await signIn(page, staff);
  await page.getByRole('link', { name: 'Menú' }).click();
  await expect(page.getByRole('heading', { name: 'Menú' })).toBeVisible();

  await page.reload();

  await expect(page.getByRole('heading', { name: 'Menú' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Menú' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeHidden();
});

test('D-151: the screens that are not seen stay open', async ({ page, staff }) => {
  await signIn(page, staff);
  const orders = await page.getByRole('heading', { name: 'Pedidos' }).elementHandle();

  await page.getByRole('link', { name: 'Conversaciones' }).click();
  await expect(page.getByRole('heading', { name: 'Conversaciones' })).toBeVisible();
  expect(await orders.isVisible()).toBe(false);

  await page.getByRole('link', { name: 'Pedidos' }).click();
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  // The same element, not another one that looks like it.
  expect(await orders.isVisible()).toBe(true);
});

test('who loses their access is out without touching anything, and comes back where they were', async ({
  page,
  restaurant,
  staff,
}) => {
  // The api looks at each open session every 15 s.
  test.setTimeout(60_000);
  await signIn(page, staff);
  await page.getByRole('link', { name: 'Por cobrar' }).click();

  await restaurant.deactivate(staff);

  await expect(page.getByText('Tu sesión terminó')).toBeVisible({ timeout: 30_000 });
  await sendSignIn(page, staff);
  await expect(page.getByRole('alert')).toContainText('no coinciden');

  await sendSignIn(page, await restaurant.changePassword(staff));
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
});

test('a panel that opens while the api does not answer says so, and gets in by itself', async ({
  page,
  staff,
}) => {
  await signIn(page, staff);
  await page.route('**/api/panel/session', (route) => route.abort());
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('El panel no responde');

  await page.unroute('**/api/panel/session');

  await expect(page.getByText(staff.name, { exact: true })).toBeVisible({ timeout: 15_000 });
});
