import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const FILE = {
  restaurant: 'Restaurante de prueba',
  products: [{ name: 'Gaseosa', category: 'Bebidas', price: 5_000 }],
  zones: [{ name: 'Centro', fee: 5_000 }],
};

/** The compiled command, as `pnpm catalog:load` runs it. */
describe('command that loads the catalog', () => {
  let db: TestDatabase;
  let directory: string;
  let phoneNumberId: string;
  let restaurantId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    directory = await mkdtemp(join(tmpdir(), 'catalog-'));
    ({ phoneNumberId, restaurantId } = await createRestaurant(db.owner));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true });
    await db.drop();
  });

  const write = async (content: unknown) => {
    const path = join(directory, 'menu.json');
    await writeFile(path, JSON.stringify(content));
    return path;
  };

  const run = (args: string[], databaseUrl: string | undefined = db.appUrl) =>
    new Promise<{ code: number | string | null | undefined; stdout: string; stderr: string }>(
      (resolve) => {
        const env = { PATH: process.env.PATH, ...(databaseUrl && { DATABASE_URL: databaseUrl }) };
        execFile(
          process.execPath,
          ['dist/main.load-catalog.js', ...args],
          { env },
          (error, stdout, stderr) => {
            resolve({ code: error ? error.code : 0, stdout, stderr });
          },
        );
      },
    );

  const productCount = async () => {
    const { rows } = await db.owner.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM products WHERE restaurant_id = $1',
      [restaurantId],
    );
    return rows[0]?.count;
  };

  it.each([
    { problem: 'without arguments', args: () => [], says: 'Uso: pnpm catalog:load' },
    {
      problem: 'with a file that does not exist',
      args: () => [phoneNumberId, join(directory, 'no-existe.json')],
      says: 'No se pudo leer',
    },
  ])('explains itself $problem', async ({ args, says }) => {
    const { code, stderr } = await run(args());

    expect(code).toBe(1);
    expect(stderr).toContain(says);
  });

  it('says what is wrong in the file and loads nothing', async () => {
    const path = await write({ ...FILE, zones: [{ name: 'Centro', fee: 5 }] });
    const { code, stderr } = await run([phoneNumberId, path]);

    expect(code).toBe(1);
    expect(stderr).toContain('zones[0].fee: ');
    expect(await productCount()).toBe(0);
  });

  it('rejects a file that is not in UTF-8, instead of storing its accents damaged', async () => {
    const path = join(directory, 'latin1.json');
    const products = [{ name: 'Café', category: 'Bebidas', price: 5_000 }];
    await writeFile(path, JSON.stringify({ ...FILE, products }), 'latin1');
    const { code, stderr } = await run([phoneNumberId, path]);

    expect(code).toBe(1);
    expect(stderr).toContain('UTF-8');
    expect(await productCount()).toBe(0);
  });

  it('says in one line that the database does not answer', async () => {
    const unreachable = 'postgresql://closy_app:secreta@127.0.0.1:1/closy';
    const { code, stderr } = await run([phoneNumberId, await write(FILE)], unreachable);

    expect(code).toBe(1);
    expect(stderr).toMatch(/^No se cargó nada: falló la base de datos.*\n$/);
    expect(stderr).not.toContain('secreta');
  });

  it('loads nothing for a number or a name that are not of the same restaurant', async () => {
    const unknown = await run(['no-existe', await write(FILE)]);
    const other = await run([phoneNumberId, await write({ ...FILE, restaurant: 'Otro' })]);

    expect([unknown.code, other.code]).toEqual([1, 1]);
    expect(unknown.stderr).toContain('Ningún restaurante');
    expect(other.stderr).toContain('«Restaurante de prueba»');
    expect(await productCount()).toBe(0);
  });

  it('does not run without a database or as the owner, who skips the row policies', async () => {
    const path = await write(FILE);
    const without = await run([phoneNumberId, path], '');
    const asOwner = await run([phoneNumberId, path], db.ownerUrl);

    expect([without.code, asOwner.code]).toEqual([1, 1]);
    expect(without.stderr).toContain('DATABASE_URL');
    expect(asOwner.stderr).toContain('closy_app');
    expect(await productCount()).toBe(0);
  });

  it('loads the file and tells what it did', async () => {
    const path = await write(FILE);
    const first = await run([phoneNumberId, path]);

    expect(first).toMatchObject({ code: 0, stderr: '' });
    expect(first.stdout).toContain('Restaurante de prueba: 1 plato y 1 zona');
    expect(await productCount()).toBe(1);

    const products = [{ name: 'Limonada', category: 'Bebidas', price: 6_000 }];
    const second = await run([phoneNumberId, await write({ ...FILE, products })]);
    expect(second.stdout).toContain('Gaseosa');
  });
});
