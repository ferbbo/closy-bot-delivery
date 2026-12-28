import { execFile } from 'node:child_process';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { PostgresPanelAccess } from '../../../../src/panel/access/postgres-panel-access.js';
import { FakeClock } from '../../../../src/platform/clock/fake-clock.js';
import { recordingLogger } from '../../../support/recording-logger.js';
import { createRestaurant } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

const PASSWORD = /^ {2}Clave: (\S+)$/m;

/** The compiled command, as `pnpm staff:access` runs it. */
describe('command of the accesses to the panel', () => {
  let db: TestDatabase;
  let access: PostgresPanelAccess;
  let restaurant: Awaited<ReturnType<typeof createRestaurant>>;
  let other: Awaited<ReturnType<typeof createRestaurant>>;

  beforeAll(async () => {
    db = await createTestDatabase();
    access = new PostgresPanelAccess(
      db.database,
      new FakeClock('2026-12-28T00:30:00Z'),
      'un secreto de prueba',
      recordingLogger().logger,
    );
    restaurant = await createRestaurant(db.owner);
    other = await createRestaurant(db.owner);
  });

  afterAll(async () => {
    await db.drop();
  });

  const run = (args: string[], url: string | null = db.ownerUrl) =>
    new Promise<{ code: number | string | null | undefined; stdout: string; stderr: string }>(
      (resolve) => {
        const env = { PATH: process.env.PATH, ...(url && { DATABASE_MIGRATION_URL: url }) };
        execFile(
          process.execPath,
          ['dist/main.staff-access.js', ...args],
          { env },
          (error, stdout, stderr) => {
            resolve({ code: error ? error.code : 0, stdout, stderr });
          },
        );
      },
    );

  const signIn = async (username: string, password: string) => {
    const result = await access.signIn({ username, password, origin: '192.0.2.1' });
    return result.outcome === 'signed_in' ? result : null;
  };

  const passwordIn = (stdout: string) => PASSWORD.exec(stdout)?.[1] ?? '';

  it('F-13: creates an access that works, and says its password only once', async () => {
    const created = await run(['create', restaurant.phoneNumberId, ' Ana.Prueba ', 'Ana Prueba']);

    expect(created).toMatchObject({ code: 0, stderr: '' });
    expect(created.stdout).toContain('Restaurante de prueba');
    expect(created.stdout).toContain('ana.prueba');
    const password = passwordIn(created.stdout);
    expect((await signIn('ana.prueba', password))?.session).toMatchObject({
      restaurantId: restaurant.restaurantId,
      name: 'Ana Prueba',
      role: 'staff',
    });
    const { rows } = await db.owner.query<{ hash: string }>(
      "SELECT password_hash AS hash FROM staff_users WHERE username = 'ana.prueba'",
    );
    expect(rows[0]?.hash).not.toContain(password);
  });

  it('does not touch the access of someone who already has that username', async () => {
    const created = await run(['create', restaurant.phoneNumberId, 'luis', 'Luis']);
    const again = await run(['create', other.phoneNumberId, 'LUIS', 'Otro Luis']);

    expect(again.code).toBe(1);
    expect(again.stderr).toContain('luis');
    expect(again.stderr).toContain('password');
    expect((await signIn('luis', passwordIn(created.stdout)))?.session.name).toBe('Luis');
  });

  it('deactivates an access: its session ends and it does not come back by itself', async () => {
    const created = await run(['create', restaurant.phoneNumberId, 'marta', 'Marta']);
    const password = passwordIn(created.stdout);
    const token = (await signIn('marta', password))?.token ?? '';

    const gone = await run(['deactivate', restaurant.phoneNumberId, 'marta']);

    expect(gone).toMatchObject({ code: 0, stderr: '' });
    expect(passwordIn(gone.stdout)).toBe('');
    expect(await access.sessionOf(token)).toBeNull();
    expect(await signIn('marta', password)).toBeNull();
  });

  it('gives a new password, which ends the sessions and brings back who was deactivated', async () => {
    const created = await run(['create', restaurant.phoneNumberId, 'pedro', 'Pedro']);
    const first = passwordIn(created.stdout);
    const token = (await signIn('pedro', first))?.token ?? '';
    await run(['deactivate', restaurant.phoneNumberId, 'pedro']);

    const changed = await run(['password', restaurant.phoneNumberId, 'pedro']);

    expect(changed.code).toBe(0);
    expect(await access.sessionOf(token)).toBeNull();
    expect(await signIn('pedro', first)).toBeNull();
    expect(await signIn('pedro', passwordIn(changed.stdout))).not.toBeNull();
  });

  it('only changes an access of the restaurant that it names', async () => {
    const created = await run(['create', restaurant.phoneNumberId, 'sara', 'Sara']);

    for (const action of ['password', 'deactivate']) {
      const { code, stderr } = await run([action, other.phoneNumberId, 'sara']);
      expect(code).toBe(1);
      expect(stderr).toContain('sara');
    }
    expect(await signIn('sara', passwordIn(created.stdout))).not.toBeNull();
  });

  it.each([
    { problem: 'without arguments', args: [] },
    { problem: 'with an action that does not exist', args: ['borrar', 'x', 'ana'] },
    { problem: 'without the name of who is created', args: ['create', 'x', 'ana'] },
    { problem: 'with an argument too many', args: ['password', 'x', 'ana', 'Ana'] },
  ])('explains itself $problem', async ({ args }) => {
    const { code, stdout, stderr } = await run(args);

    expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
    expect(stderr).toContain('Uso: pnpm staff:access');
  });

  it.each(['a', 'ana maria', 'añá', '-ana', 'a'.repeat(61)])(
    'does not create the username %j, which would be hard to write in a tablet',
    async (username) => {
      const { code, stderr } = await run(['create', restaurant.phoneNumberId, username, 'Ana']);

      expect(code).toBe(1);
      expect(stderr).toContain('El usuario');
    },
  );

  it('says in one line what failed, without the password of the database', async () => {
    const unknown = await run(['create', 'no-existe', 'ana', 'Ana']);
    const without = await run(['create', restaurant.phoneNumberId, 'ana', 'Ana'], null);
    const unreachable = await run(
      ['create', restaurant.phoneNumberId, 'ana', 'Ana'],
      'postgresql://closy:secreta@127.0.0.1:1/closy',
    );

    expect([unknown.code, without.code, unreachable.code]).toEqual([1, 1, 1]);
    expect(unknown.stderr).toContain('Ningún restaurante');
    expect(without.stderr).toContain('DATABASE_MIGRATION_URL');
    expect(unreachable.stderr).toMatch(/^No se cambió nada: falló la base de datos.*\n$/);
    expect(unreachable.stderr).not.toContain('secreta');
  });

  it('does not work with the role of the application, which cannot write accesses', async () => {
    const asApp = await run(['create', restaurant.phoneNumberId, 'ana', 'Ana'], db.appUrl);

    expect(asApp.code).toBe(1);
    expect(asApp.stdout).toBe('');
  });
});
