import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { StaffAccounts } from '../../../src/panel/access/staff-accounts.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { PANEL_SESSION_MS, SIGN_IN_ATTEMPTS_LIMIT } from '../../../src/platform/config/limits.js';
import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import { type Api, cookieIn, newAdmin, startApi } from './admin-app.js';

describe('F-29: the access to the administration of the service', () => {
  let db: TestDatabase;
  let clock: FakeClock;
  let api: Api;
  let staff: StaffAccounts;

  beforeAll(async () => {
    db = await createTestDatabase();
    clock = new FakeClock('2027-01-02T02:00:00Z');
    api = await startApi(db, clock);
    staff = new StaffAccounts(db.ownerUrl);
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE admin_users');
  });

  afterAll(async () => {
    await staff.close();
    await api.close();
    await db.drop();
  });

  const create = async (username: string) => {
    const created = await api.accounts.create(username, 'Proveedor de prueba');
    return ('password' in created && created.password) || '';
  };

  /** Somebody of a restaurant, with the same username as the one of the service. */
  const newStaff = async (username: string) => {
    const { phoneNumberId } = await createRestaurant(db.owner);
    const created = await staff.create({ phoneNumberId, username, name: 'Ana' });
    return ('password' in created && created.password) || '';
  };

  it('opens a session of its own, which the page cannot read', async () => {
    const response = await api.signIn('admin', ' Proveedor ', await create('proveedor'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: 'Proveedor de prueba' });
    expect((response.headers.get('set-cookie') ?? '').split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=43200',
      'Path=/api/admin',
      'SameSite=Strict',
    ]);
    const session = await api.get('admin/session', cookieIn(response));
    expect(session).toMatchObject({ status: 200, body: { name: 'Proveedor de prueba' } });
    expect(session.headers.get('cache-control')).toBe('no-store');
  });

  it('T-44: whoever works in a restaurant does not get in, not even with the same username', async () => {
    await create('compartido');
    const password = await newStaff('compartido');

    expect((await api.signIn('admin', 'compartido', password)).status).toBe(401);
    expect((await api.signIn('panel', 'compartido', password)).status).toBe(200);
  });

  it('T-44: whoever operates the service does not get into the panel of a restaurant', async () => {
    const password = await create('dos.areas');
    await newStaff('dos.areas');

    expect((await api.signIn('panel', 'dos.areas', password)).status).toBe(401);
  });

  it('T-44: the session of one is worth nothing in the other, also under the other name', async () => {
    const admin = await newAdmin(api);
    const person = cookieIn(await api.signIn('panel', 'ana.sesion', await newStaff('ana.sesion')));
    const [adminToken, staffToken] = [admin, person].map((cookie) => cookie.split('=')[1] ?? '');

    expect((await api.get('admin/session', admin)).status).toBe(200);
    expect((await api.get('panel/session', person)).status).toBe(200);
    for (const cookie of [person, `closy_admin_session=${staffToken ?? ''}`]) {
      expect((await api.get('admin/session', cookie)).status).toBe(401);
    }
    for (const cookie of [admin, `closy_session=${adminToken ?? ''}`]) {
      expect((await api.get('panel/session', cookie)).status).toBe(401);
    }
  });

  it('ends when the account is deactivated, and comes back only with another password', async () => {
    const cookie = await newAdmin(api, 'temporal');

    await api.accounts.deactivate('temporal');
    expect((await api.get('admin/session', cookie)).status).toBe(401);

    const changed = await api.accounts.changePassword('temporal');
    expect((await api.get('admin/session', cookie)).status).toBe(401);
    const password = ('password' in changed && changed.password) || '';
    expect((await api.signIn('admin', 'temporal', password)).status).toBe(200);
  });

  it('ends when its time is over', async () => {
    const cookie = await newAdmin(api);

    clock.advance(PANEL_SESSION_MS);

    expect((await api.get('admin/session', cookie)).status).toBe(401);
  });

  it('makes whoever keeps failing wait, even with the right password', async () => {
    const password = await create('insistente');
    for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
      expect((await api.signIn('admin', 'insistente', 'otra')).status).toBe(401);
    }

    expect((await api.signIn('admin', 'insistente', password)).status).toBe(429);
  });

  it('the application cannot list the accounts nor see one that is not active', async () => {
    await create('guardado');
    const { rows } = await db.owner.query<{ id: string }>('SELECT id FROM admin_users');
    const id = rows[0]?.id ?? '';

    await expect(db.app.query('SELECT * FROM admin_users')).rejects.toThrow('permission denied');
    expect(await db.database.readAdminUser(id)).toMatchObject({ name: 'Proveedor de prueba' });
    await api.accounts.deactivate('guardado');
    expect(await db.database.readAdminUser(id)).toBeUndefined();
    expect(await db.database.findAdminUserByUsername('guardado')).toBeUndefined();
  });
});
