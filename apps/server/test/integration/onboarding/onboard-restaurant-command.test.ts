import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { AccessTokenVault } from '../../../src/platform/whatsapp/access-token-vault.js';
import type { FakeMetaAccount } from '../../support/meta/fake-meta-account.js';
import { FakeGraphApi } from '../../support/meta/fake-graph-api.js';
import { createStaffUser } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const TOKEN = 'fake-access-token';
const KEY = 'una clave de prueba';
const PIN = '123456';
const FILE = {
  name: 'Restaurante de prueba',
  whatsappNumber: '573000000011',
  appId: '3001',
  messagingAccountId: '2001',
  openingHours: [{ days: ['lunes'], open: '11:00', close: '22:00' }],
  paymentMethods: ['cash'],
};

/** The compiled command, as `pnpm restaurant:onboard` runs it, against the fake Meta. */
describe('command that connects a restaurant with Meta', () => {
  let db: TestDatabase;
  let directory: string;
  let graph: FakeGraphApi;
  let account: FakeMetaAccount;
  let apiUrl: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    directory = await mkdtemp(join(tmpdir(), 'onboarding-'));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true });
    await db.drop();
  });

  beforeEach(async () => {
    graph = new FakeGraphApi({ accessToken: TOKEN });
    account = graph.account;
    apiUrl = await graph.start();
  });

  afterEach(async () => {
    await graph.stop();
    await db.owner.query('TRUNCATE restaurants CASCADE');
  });

  const run = async (
    action: string,
    {
      file = {},
      env = {},
    }: { file?: Record<string, unknown>; env?: Record<string, string | undefined> } = {},
  ) => {
    const path = join(directory, 'restaurante.json');
    await writeFile(path, JSON.stringify({ ...FILE, ...file }));
    return execute([action, path], env);
  };

  const execute = (args: string[], env: Record<string, string | undefined> = {}) =>
    new Promise<{ code: number | string | null | undefined; stdout: string; stderr: string }>(
      (resolve) => {
        const complete = {
          PATH: process.env.PATH,
          DATABASE_MIGRATION_URL: db.ownerUrl,
          CREDENTIALS_ENCRYPTION_KEY: KEY,
          WHATSAPP_API_URL: apiUrl,
          WHATSAPP_API_VERSION: 'v27.0',
          WHATSAPP_APP_SECRET: account.appSecret,
          WHATSAPP_ACCESS_TOKEN: TOKEN,
          WHATSAPP_PIN: PIN,
          ...env,
        };
        execFile(
          process.execPath,
          ['dist/main.onboard-restaurant.js', ...args],
          { env: complete },
          (error, stdout, stderr) => {
            resolve({ code: error ? error.code : 0, stdout, stderr });
          },
        );
      },
    );

  const restaurants = async () => {
    const { rows } = await db.owner.query<Record<string, unknown>>(
      'SELECT * FROM restaurants ORDER BY created_at',
    );
    return rows;
  };

  /** What `catalog:load` and `staff:access` leave. */
  const fillIn = async () => {
    const [restaurant] = await restaurants();
    const id = restaurant?.id as string;
    await db.owner.query(
      `INSERT INTO products (restaurant_id, name, price, category) VALUES ($1, 'Gaseosa', 5000, 'Bebidas')`,
      [id],
    );
    await db.owner.query(
      `INSERT INTO delivery_zones (restaurant_id, name, neighborhoods, fee) VALUES ($1, 'Centro', '{}', 5000)`,
      [id],
    );
    await createStaffUser(db.owner, id);
    return id;
  };

  /** Without the queries, which carry the tokens. */
  const written = () => graph.calls.filter((call) => call.startsWith('POST '));

  describe('save', () => {
    it('stores the restaurant with its token sealed, and changes nothing in Meta', async () => {
      const { code, stdout, stderr } = await run('save');

      expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
      expect(stdout).toContain('1001');
      expect(stdout).toContain('todavía no contesta');
      expect(stdout).not.toContain(TOKEN);
      const [restaurant, ...others] = await restaurants();
      expect(others).toEqual([]);
      expect(restaurant).toMatchObject({
        name: 'Restaurante de prueba',
        whatsapp_number: '573000000011',
        whatsapp_phone_number_id: '1001',
        opening_hours: [{ day: 1, open: '11:00', close: '22:00' }],
        payment_methods: '{cash}',
        prepayment_policy: 'never',
      });
      const sealed = restaurant?.whatsapp_token_encrypted as string;
      expect(sealed).not.toContain(TOKEN);
      expect(new AccessTokenVault(KEY).open(restaurant?.id as string, sealed)).toBe(TOKEN);
      expect(written()).toEqual([]);
      expect(account.subscribed).toBe(false);
    });

    it('may be repeated: the file rules, and what it does not say stays', async () => {
      await run('save');
      await db.owner.query('UPDATE restaurants SET manual_approval_threshold = 500000');

      const again = await run('save', { file: { policies: 'Sin cambios.', faqs: [] } });

      expect(again.code).toBe(0);
      expect(await restaurants()).toEqual([
        expect.objectContaining({ policies: 'Sin cambios.', manual_approval_threshold: 500_000 }),
      ]);
    });

    it('keeps the restaurant if Meta gave another identifier to its number', async () => {
      await run('save');
      const [before] = await restaurants();
      Object.assign(account.numbers[0] ?? {}, { id: '1002' });

      expect((await run('save')).code).toBe(0);

      expect(await restaurants()).toEqual([
        expect.objectContaining({ id: before?.id, whatsapp_phone_number_id: '1002' }),
      ]);
    });

    it('says that the bot already answers, when it is saved again after connecting it', async () => {
      await run('save');
      await fillIn();
      await run('connect');

      const { code, stdout } = await run('save');

      expect(code).toBe(0);
      expect(stdout).toContain('ya contesta');
      expect(stdout).not.toContain('todavía no contesta');
      expect(stdout).not.toContain('Urgente');
    });

    it('warns of what is missing if Meta already sent us the messages of a new restaurant', async () => {
      account.subscribed = true;
      Object.assign(account.numbers[0] ?? {}, { status: 'CONNECTED', platform_type: 'CLOUD_API' });

      const { code, stdout } = await run('save');

      expect(code).toBe(0);
      expect(stdout).toContain('ya contesta');
      expect(stdout).toContain('Ningún plato a la venta');
      expect(stdout).toContain('Nadie puede entrar al panel');
    });

    it('does not create twice a restaurant that changed its number', async () => {
      await run('save');
      const before = await restaurants();
      Object.assign(account.numbers[0] ?? {}, {
        id: '1002',
        display_phone_number: '+57 300 0000022',
      });

      const { code, stderr } = await run('save', { file: { whatsappNumber: '573000000022' } });

      expect(code).toBe(1);
      expect(stderr).toContain('573000000011');
      expect(await restaurants()).toEqual(before);
    });

    it('does not write over another restaurant', async () => {
      await run('save');
      const before = await restaurants();

      const { code, stderr } = await run('save', { file: { name: 'Otro restaurante' } });

      expect(code).toBe(1);
      expect(stderr).toContain('«Restaurante de prueba»');
      expect(await restaurants()).toEqual(before);
    });

    it('warns that the token expires, with the day in Bogotá', async () => {
      account.token.expires_at = Date.parse('2027-03-01T03:00:00Z') / 1_000;

      const { code, stdout } = await run('save');

      expect(code).toBe(0);
      expect(stdout).toContain('28 de febrero de 2027');
    });

    it.each<[string, (account: FakeMetaAccount) => void, string]>([
      ['the token no longer works', ({ token }) => (token.is_valid = false), 'token'],
      [
        'the token lacks a permission',
        ({ token }) => (token.scopes = ['whatsapp_business_management']),
        'whatsapp_business_messaging',
      ],
      ['the token is of another app', ({ token }) => (token.app_id = '9'), 'WHATSAPP_APP_SECRET'],
      ['the number is not in the account', (all) => (all.numbers = []), '573000000011'],
      [
        'the number is only in the app of the phone',
        ({ numbers }) => Object.assign(numbers[0] ?? {}, { is_on_biz_app: true }),
        'WhatsApp Business',
      ],
    ])('stores nothing if %s', async (_name, change, said) => {
      change(account);

      const { code, stdout, stderr } = await run('save');

      expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
      expect(stderr).toContain(said);
      expect(stderr).not.toContain(TOKEN);
      expect(await restaurants()).toEqual([]);
    });
  });

  describe('connect', () => {
    beforeEach(async () => {
      await run('save');
      graph.calls.length = 0;
    });

    it('registers the number and subscribes the app', async () => {
      await fillIn();

      const { code, stdout, stderr } = await run('connect');

      expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
      expect(stdout).toContain('https://closy.example.com/webhooks/whatsapp');
      expect(stdout).not.toContain(PIN);
      expect(account).toMatchObject({ pin: PIN, subscribed: true });
      expect(written()).toEqual(['POST /v27.0/1001/register', 'POST /v27.0/2001/subscribed_apps']);
    });

    it('may be repeated without registering again, and then needs no PIN', async () => {
      await fillIn();
      await run('connect');
      graph.calls.length = 0;

      const { code } = await run('connect', { env: { WHATSAPP_PIN: undefined } });

      expect(code).toBe(0);
      expect(written()).toEqual(['POST /v27.0/2001/subscribed_apps']);
    });

    it('does not register a number shared with the app, and says how to answer', async () => {
      await fillIn();
      Object.assign(account.numbers[0] ?? {}, {
        status: 'CONNECTED',
        platform_type: 'CLOUD_API',
        is_on_biz_app: true,
      });

      const { code, stdout } = await run('connect');

      expect(code).toBe(0);
      expect(stdout).toContain('WhatsApp Business');
      expect(written()).toEqual(['POST /v27.0/2001/subscribed_apps']);
    });

    it('does not connect a restaurant that could not take an order', async () => {
      const { code, stderr } = await run('connect');

      expect(code).toBe(1);
      expect(stderr).toContain('catalog:load');
      expect(stderr).toContain('staff:access');
      expect(graph.calls).toEqual([]);
    });

    it.each([
      { openingHours: [{ days: ['martes'], open: '11:00', close: '22:00' }] },
      { paymentMethods: ['cash', 'nequi'] },
      { prepayment: 'transfer_only' },
      { policies: 'Otra cosa.' },
      { faqs: [{ question: '¿Hay parqueadero?', answer: 'Sí.' }] },
    ])('does not ignore a file that changed and was not saved: %j', async (file) => {
      await fillIn();

      const { code, stderr } = await run('connect', { file });

      expect(code).toBe(1);
      expect(stderr).toContain('«save»');
      expect(graph.calls).toEqual([]);
    });

    it('does not connect if nobody can enter the panel', async () => {
      await fillIn();
      await db.owner.query('UPDATE staff_users SET active = false');

      const { code, stderr } = await run('connect');

      expect(code).toBe(1);
      expect(stderr).toContain('staff:access');
      expect(stderr).not.toContain('catalog:load');
    });

    it.each<
      [string, (account: FakeMetaAccount) => void, Record<string, string | undefined>, string]
    >([
      ['the app has no webhook', (all) => (all.webhooks = []), {}, '/webhooks/whatsapp'],
      ['there is no PIN', () => undefined, { WHATSAPP_PIN: undefined }, 'WHATSAPP_PIN'],
      ['the PIN is not six digits', () => undefined, { WHATSAPP_PIN: '12a456' }, 'WHATSAPP_PIN'],
      [
        'another key sealed the token',
        () => undefined,
        { CREDENTIALS_ENCRYPTION_KEY: 'otra clave de prueba' },
        'CREDENTIALS_ENCRYPTION_KEY',
      ],
      [
        'Meta gave another identifier to the number',
        ({ numbers }) => Object.assign(numbers[0] ?? {}, { id: '1002' }),
        {},
        'save',
      ],
    ])('changes nothing in Meta if %s', async (_name, change, env, said) => {
      await fillIn();
      change(account);

      const { code, stdout, stderr } = await run('connect', { env });

      expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
      expect(stderr).toContain(said);
      expect(written()).toEqual([]);
    });

    it('explains that the PIN is another one, and does not subscribe the app', async () => {
      await fillIn();
      account.pin = '654321';

      const { code, stderr } = await run('connect');

      expect(code).toBe(1);
      expect(stderr).toContain('PIN');
      expect(stderr).toContain('133005');
      expect(account.subscribed).toBe(false);
    });

    it('needs the restaurant to be saved', async () => {
      await db.owner.query('TRUNCATE restaurants CASCADE');

      const { code, stderr } = await run('connect');

      expect(code).toBe(1);
      expect(stderr).toContain('save');
    });
  });

  it.each([
    { problem: 'without arguments', args: [] },
    { problem: 'with an action that does not exist', args: ['borrar', 'x.json'] },
    { problem: 'with an argument too many', args: ['save', 'x.json', 'y.json'] },
  ])('explains itself $problem', async ({ args }) => {
    const { code, stdout, stderr } = await execute(args);

    expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
    expect(stderr).toContain('Uso: pnpm restaurant:onboard');
  });

  it('says what is missing or wrong, without any secret', async () => {
    const withoutFile = await execute(['save', join(directory, 'no-existe.json')]);
    const wrongFile = await run('save', { file: { openingHours: [] } });
    const withoutToken = await run('save', {
      env: { WHATSAPP_ACCESS_TOKEN: '', WHATSAPP_API_URL: undefined },
    });
    const withoutMeta = await run('save', { env: { WHATSAPP_API_URL: 'http://127.0.0.1:1' } });
    const withoutDatabase = await run('save', {
      env: { DATABASE_MIGRATION_URL: 'postgresql://closy:secreta@127.0.0.1:1/closy' },
    });

    const all = [withoutFile, wrongFile, withoutToken, withoutMeta, withoutDatabase];
    expect(all.map(({ code }) => code)).toEqual([1, 1, 1, 1, 1]);
    expect(withoutFile.stderr).toContain('No se pudo leer');
    expect(wrongFile.stderr).toContain('openingHours');
    expect(withoutToken.stderr).toContain('WHATSAPP_API_URL, WHATSAPP_ACCESS_TOKEN');
    expect(withoutMeta.stderr).toContain('Meta no respondió');
    expect(withoutDatabase.stderr).toMatch(/^No se guardó nada: falló la base de datos.*\n$/);
    for (const { stderr } of all) {
      expect(stderr).not.toMatch(/secreta|fake-/);
    }
  });
});
