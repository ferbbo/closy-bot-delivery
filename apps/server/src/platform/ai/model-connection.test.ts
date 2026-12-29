import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import { FakeClock } from '../clock/fake-clock.js';
import type { AppConfig } from '../config/app-config.js';
import { CallTally } from './call-tally.js';
import { FakeDecider, FakeInjectionGuard, FakeLanguageModel } from './fake-ai.js';
import { HttpDecider } from './http-decider.js';
import { InjectionGuardWithBackup, LanguageModelWithBackup } from './model-backup.js';
import { connectModels } from './model-connection.js';

const CONFIGURED: AppConfig = {
  NODE_ENV: 'development',
  PORT: 3000,
  LOG_LEVEL: 'info',
  GROQ_API_KEY: 'groq-key-value',
  OPENROUTER_API_KEY: 'openrouter-key-value',
  AGENT_MODEL: 'agent',
  AGENT_FALLBACK_MODEL: 'fallback',
  DECIDER_MODEL: 'decider',
  INJECTION_GUARD_MODEL: 'guard',
};

describe('connectModels', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    'GROQ_API_KEY',
    'OPENROUTER_API_KEY',
    'AGENT_MODEL',
    'AGENT_FALLBACK_MODEL',
    'DECIDER_MODEL',
    'INJECTION_GUARD_MODEL',
  ] as const)('simulates all of them without %s, and says so once', (missing) => {
    const { logger, records } = recordingLogger();
    const models = connectModels(
      { ...CONFIGURED, [missing]: undefined },
      logger,
      new CallTally(new FakeClock('2026-12-29T00:00:00Z')),
    );

    expect(models.model).toBeInstanceOf(FakeLanguageModel);
    expect(models.decider).toBeInstanceOf(FakeDecider);
    expect(models.injectionGuard).toBeInstanceOf(FakeInjectionGuard);
    expect(records).toMatchObject([{ level: 'warn' }]);
  });

  it('has a backup for the model and for the guard when everything is configured', () => {
    const { logger, records } = recordingLogger();
    const { model, decider, injectionGuard } = connectModels(
      CONFIGURED,
      logger,
      new CallTally(new FakeClock('2026-12-29T00:00:00Z')),
    );

    expect(model).toBeInstanceOf(LanguageModelWithBackup);
    expect(decider).toBeInstanceOf(HttpDecider);
    expect(injectionGuard).toBeInstanceOf(InjectionGuardWithBackup);
    expect(records).toEqual([]);
  });

  it('asks each provider for its model, with its key', async () => {
    const calls = recordFetch();
    const { model, decider, injectionGuard } = connectModels(
      CONFIGURED,
      recordingLogger().logger,
      new CallTally(new FakeClock('2026-12-29T00:00:00Z')),
    );

    await model.reply({
      instructions: '',
      messages: [],
      tools: [],
      maxOutputTokens: 300,
      timeoutMs: 1_000,
    });
    await decider.decide({ question: '¿Confirma?', subject: { text: 'sí' }, timeoutMs: 1_000 });
    await injectionGuard.assess({ text: 'hola', timeoutMs: 1_000 });

    const groq = 'https://api.groq.com/openai/v1/chat/completions';
    const openRouter = 'https://openrouter.ai/api/v1';
    expect(calls).toMatchObject([
      { url: groq, key: 'Bearer groq-key-value', body: { model: 'agent' } },
      {
        url: `${openRouter}/chat/completions`,
        key: 'Bearer openrouter-key-value',
        body: { model: 'fallback', provider: { ignore: ['groq'], data_collection: 'deny' } },
      },
      {
        url: `${openRouter}/decisions`,
        key: 'Bearer openrouter-key-value',
        body: { model: 'decider' },
      },
      { url: groq, key: 'Bearer groq-key-value', body: { model: 'guard' } },
      { url: `${openRouter}/decisions`, body: { model: 'decider', state: 'hola' } },
    ]);
  });
});

/** Every provider refuses, so that each call also reaches its backup. */
function recordFetch() {
  const calls: { url: string; key: string | null; body: unknown }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((url, request) => {
    calls.push({
      url: url as string,
      key: new Headers(request?.headers).get('Authorization'),
      body: JSON.parse(request?.body as string) as unknown,
    });
    return Promise.resolve(new Response('{}', { status: 403 }));
  });
  return calls;
}
