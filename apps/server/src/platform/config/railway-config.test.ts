import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from '@jest/globals';

import { APP_CONFIG_VARIABLES } from './app-config.js';
import { SHUTDOWN_LIMIT_MS } from './limits.js';

const ROOT = new URL('../../../../../', import.meta.url);

/** Railway gives the port. */
const GIVEN_BY_RAILWAY = ['PORT'];
/** Read by the command before the deployment. */
const OF_THE_MIGRATIONS = ['DATABASE_MIGRATION_URL'];

/**
 * It is read as text: the package that evaluates it is not a dependency (D-177). `railway config
 * plan` checks the rest.
 */
describe('.railway/railway.ts', () => {
  const source = readFileSync(new URL('.railway/railway.ts', ROOT), 'utf8');

  it('sets exactly the variables that a process needs to start in production', () => {
    const settings = /const settings = \{(.*?)\n {2}\};/s.exec(source)?.[1] ?? '';
    const names = [...settings.matchAll(/^ {4}([A-Z_]+):/gm)].map(([, name]) => name);

    expect(names).not.toHaveLength(0);
    expect([...names, ...GIVEN_BY_RAILWAY].sort()).toEqual(
      [...APP_CONFIG_VARIABLES, ...OF_THE_MIGRATIONS].sort(),
    );
  });

  it('connects as the role without privileges, and migrates with the owner of the same base', () => {
    expect(source).toContain('`postgresql://closy_app:');
    for (const name of ['PGHOST', 'PGPORT', 'PGDATABASE']) {
      // As it is written there: the first `$` is for Railway, the second one for TypeScript.
      expect(source).toContain('\\${{${inUse}.' + name + '}}');
    }
    expect(source).toContain('const postgres = databaseOf(inUse);');
    expect(source).toContain('DATABASE_MIGRATION_URL: postgres.env.DATABASE_URL');
  });

  it('gives a process more time to stop than what it takes at most', () => {
    const seconds = Number(/drainingSeconds: (\d+)/.exec(source)?.[1]);

    expect(seconds * 1_000).toBeGreaterThan(SHUTDOWN_LIMIT_MS);
  });

  it('starts the processes that exist', () => {
    expect(source).toContain('start: `node dist/main.${name}.js`');
    for (const name of ['api', 'worker']) {
      expect(source).toContain(`processOf('${name}')`);
      expect(existsSync(new URL(`apps/server/src/main.${name}.ts`, ROOT))).toBe(true);
    }
  });
});
