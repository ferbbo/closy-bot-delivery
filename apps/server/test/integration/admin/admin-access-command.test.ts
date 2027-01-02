import { execFile } from 'node:child_process';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { isPassword } from '../../../src/panel/access/passwords.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const PASSWORD = /^ {2}Clave: (\S+)$/m;

/** The compiled command, as `pnpm admin:access` runs it. */
describe('command of the accesses to the administration', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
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
          ['dist/main.admin-access.js', ...args],
          { env },
          (error, stdout, stderr) => {
            resolve({ code: error ? error.code : 0, stdout, stderr });
          },
        );
      },
    );

  const stored = async (username: string) => {
    const { rows } = await db.owner.query<{ name: string; hash: string; active: boolean }>(
      'SELECT name, password_hash AS hash, active FROM admin_users WHERE username = $1',
      [username],
    );
    return rows[0];
  };

  const opens = async (username: string, stdout: string) =>
    isPassword(PASSWORD.exec(stdout)?.[1] ?? '', (await stored(username))?.hash ?? null);

  it('creates an access, changes its password and deactivates it', async () => {
    const created = await run(['create', ' Proveedor ', 'Nombre de prueba']);
    expect(created).toMatchObject({ code: 0, stderr: '' });
    expect(await stored('proveedor')).toMatchObject({ name: 'Nombre de prueba', active: true });
    expect(await opens('proveedor', created.stdout)).toBe(true);

    expect(await run(['deactivate', 'proveedor'])).toMatchObject({ code: 0, stderr: '' });
    expect(await stored('proveedor')).toMatchObject({ active: false });

    const changed = await run(['password', 'PROVEEDOR']);
    expect(changed.code).toBe(0);
    expect(await stored('proveedor')).toMatchObject({ active: true });
    expect(await opens('proveedor', changed.stdout)).toBe(true);
    expect(await opens('proveedor', created.stdout)).toBe(false);
  });

  it('does not touch the access that already has that username', async () => {
    const created = await run(['create', 'unico', 'Uno']);
    const again = await run(['create', 'UNICO', 'Otro']);

    expect(again).toMatchObject({ code: 1, stdout: '' });
    expect(again.stderr).toContain('Ya hay un acceso');
    expect(await stored('unico')).toMatchObject({ name: 'Uno' });
    expect(await opens('unico', created.stdout)).toBe(true);
  });

  it.each([
    { problem: 'without arguments', args: [] },
    { problem: 'with an action that does not exist', args: ['borrar', 'ana'] },
    { problem: 'without the name of who is created', args: ['create', 'ana'] },
    { problem: 'with an argument too many', args: ['password', 'ana', 'Ana'] },
  ])('explains itself $problem', async ({ args }) => {
    const { code, stdout, stderr } = await run(args);

    expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
    expect(stderr).toContain('Uso: pnpm admin:access');
  });

  it('says in one line what failed, without the password of the database', async () => {
    const failures = [
      [await run(['deactivate', 'nadie']), 'No hay un acceso'],
      [await run(['create', 'a', 'Ana']), 'El usuario'],
      [await run(['create', 'ana', 'Ana'], null), 'DATABASE_MIGRATION_URL'],
      [
        await run(['create', 'ana', 'Ana'], 'postgresql://closy:secreta@127.0.0.1:1/closy'),
        'No se cambió nada',
      ],
      // The role of the application cannot write them.
      [await run(['create', 'ana', 'Ana'], db.appUrl), 'No se cambió nada'],
    ] as const;

    for (const [{ code, stdout, stderr }, text] of failures) {
      expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
      expect(stderr).toContain(text);
      expect(stderr.trim()).not.toContain('\n');
      expect(stderr).not.toContain('secreta');
    }
    expect(await stored('ana')).toBeUndefined();
  });
});
