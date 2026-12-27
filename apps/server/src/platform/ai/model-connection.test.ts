import { describe, expect, it } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { AppConfig } from '../config/app-config.js';
import { FakeDecider, FakeInjectionGuard, FakeLanguageModel } from './fake-ai.js';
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
  it.each([
    'GROQ_API_KEY',
    'OPENROUTER_API_KEY',
    'AGENT_MODEL',
    'AGENT_FALLBACK_MODEL',
    'DECIDER_MODEL',
    'INJECTION_GUARD_MODEL',
  ] as const)('simulates all of them without %s, and says so once', (missing) => {
    const { logger, records } = recordingLogger();
    const models = connectModels({ ...CONFIGURED, [missing]: undefined }, logger);

    expect(models.model).toBeInstanceOf(FakeLanguageModel);
    expect(models.decider).toBeInstanceOf(FakeDecider);
    expect(models.injectionGuard).toBeInstanceOf(FakeInjectionGuard);
    expect(records).toMatchObject([{ level: 'warn' }]);
  });

  it('does not use the fake ones when everything is configured', async () => {
    const { logger, records } = recordingLogger();
    const { model, decider, injectionGuard } = connectModels(CONFIGURED, logger);
    const pending = 'Los modelos todavía no existen: los implementa M4.2';

    expect(records).toEqual([]);
    // Until M4.2.
    await expect(
      model.reply({
        instructions: '',
        messages: [],
        tools: [],
        maxOutputTokens: 300,
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow(pending);
    await expect(
      decider.decide({ question: '¿Confirma?', subject: { text: 'sí' }, timeoutMs: 1_000 }),
    ).rejects.toThrow(pending);
    await expect(injectionGuard.assess({ text: 'hola', timeoutMs: 1_000 })).rejects.toThrow(
      pending,
    );
  });
});
