import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { describe, expect, it } from '@jest/globals';

import { APP_CONFIG_VARIABLES, parseAppConfig, secretsOf } from './app-config.js';

const ENV_EXAMPLE = new URL('../../../../../.env.example', import.meta.url);

/** Read by other commands, never by the api or worker processes. */
const VARIABLES_OF_OTHER_COMMANDS = ['DATABASE_MIGRATION_URL'];

const PRODUCTION_ENV = {
  NODE_ENV: 'production',
  PORT: '8080',
  LOG_LEVEL: 'warn',
  DATABASE_URL: 'postgresql://app:secret@db.internal:5432/closy',
  WHATSAPP_API_URL: 'https://graph.example.com',
  WHATSAPP_API_VERSION: 'v1',
  WHATSAPP_APP_SECRET: 'app-secret',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token',
  GROQ_API_KEY: 'groq-key',
  OPENROUTER_API_KEY: 'openrouter-key',
  AGENT_MODEL: 'agent',
  AGENT_FALLBACK_MODEL: 'fallback',
  TRANSCRIBER_MODEL: 'transcriber',
  INJECTION_GUARD_MODEL: 'guard',
  DECIDER_MODEL: 'decider',
  BUCKET_ENDPOINT: 'https://bucket.example.com',
  BUCKET_REGION: 'auto',
  BUCKET_NAME: 'closy',
  BUCKET_ACCESS_KEY_ID: 'access-key',
  BUCKET_SECRET_ACCESS_KEY: 'secret-key',
  SESSION_SECRET: 'session-secret',
  CREDENTIALS_ENCRYPTION_KEY: 'encryption-key',
  ALERTS_WEBHOOK_URL: 'https://chat.example.com/hooks/1',
};

function problemsOf(env: Record<string, string | undefined>): string[] {
  const result = parseAppConfig(env);
  return result.ok ? [] : result.problems;
}

describe('parseAppConfig', () => {
  it('converts the port to a number and applies the defaults', () => {
    expect(parseAppConfig({ NODE_ENV: 'development' })).toEqual({
      ok: true,
      config: { NODE_ENV: 'development', PORT: 3000, LOG_LEVEL: 'info' },
    });
  });

  it('accepts a complete production environment', () => {
    expect(parseAppConfig(PRODUCTION_ENV)).toEqual({
      ok: true,
      config: { ...PRODUCTION_ENV, PORT: 8080 },
    });
  });

  it('rejects a missing NODE_ENV instead of assuming one', () => {
    expect(problemsOf({})).toEqual(['NODE_ENV: falta']);
  });

  it.each(Object.keys(PRODUCTION_ENV).filter((name) => !['PORT', 'LOG_LEVEL'].includes(name)))(
    'does not start in production without %s',
    (name) => {
      expect(problemsOf({ ...PRODUCTION_ENV, [name]: undefined })).toEqual([`${name}: falta`]);
    },
  );

  it('treats an empty value as missing', () => {
    expect(parseAppConfig({ NODE_ENV: 'test', PORT: '', GROQ_API_KEY: '' })).toEqual({
      ok: true,
      config: { NODE_ENV: 'test', PORT: 3000, LOG_LEVEL: 'info' },
    });
    expect(problemsOf({ ...PRODUCTION_ENV, GROQ_API_KEY: '' })).toHaveLength(1);
  });

  it.each([
    ['PORT', '70000'],
    ['PORT', 'abc'],
    ['LOG_LEVEL', 'loud'],
    ['NODE_ENV', 'staging'],
    ['DATABASE_URL', 'mysql://db/closy'],
    ['WHATSAPP_API_URL', 'graph.example.com'],
    ['BUCKET_ENDPOINT', 'ftp://bucket.example.com'],
  ])('rejects %s=%s', (name, value) => {
    expect(problemsOf({ NODE_ENV: 'development', [name]: value })).toEqual([
      expect.stringMatching(new RegExp(`^${name}: `)),
    ]);
  });

  it('rejects in production a secret too short to be hidden in the logs', () => {
    expect(problemsOf({ ...PRODUCTION_ENV, SESSION_SECRET: 'corto' })).toEqual([
      expect.stringMatching(/^SESSION_SECRET: (?!.*corto)/),
    ]);
    expect(problemsOf({ NODE_ENV: 'development', SESSION_SECRET: 'corto' })).toEqual([]);
  });

  it('reports every problem at once and never the received value', () => {
    const problems = problemsOf({
      NODE_ENV: 'development',
      PORT: 'port-with-secret',
      DATABASE_URL: 'mysql://user:password-with-secret@db/closy',
    });

    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).not.toContain('secret');
  });
});

describe('secretsOf', () => {
  it('returns every secret that is configured', () => {
    const result = parseAppConfig(PRODUCTION_ENV);
    const secrets = result.ok ? secretsOf(result.config) : [];

    expect(secrets.sort()).toEqual(
      [
        PRODUCTION_ENV.DATABASE_URL,
        PRODUCTION_ENV.ALERTS_WEBHOOK_URL,
        'access-key',
        'app-secret',
        'encryption-key',
        'groq-key',
        'openrouter-key',
        'secret-key',
        'session-secret',
        'verify-token',
      ].sort(),
    );
  });

  it('leaves out the ones that are missing in local', () => {
    expect(secretsOf({ NODE_ENV: 'test', PORT: 3000, LOG_LEVEL: 'info' })).toEqual([]);
  });
});

describe('.env.example', () => {
  it('lists exactly the variables that the processes validate, plus those of other commands', () => {
    const documented = Object.keys(parseEnv(readFileSync(ENV_EXAMPLE, 'utf8')));

    expect(documented.sort()).toEqual(
      [...APP_CONFIG_VARIABLES, ...VARIABLES_OF_OTHER_COMMANDS].sort(),
    );
  });
});
