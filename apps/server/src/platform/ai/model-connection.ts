import { type Clock, SystemClock } from '../clock/clock.js';
import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import { type CallTally, CountedLanguageModel } from './call-tally.js';
import type { Decider } from './decider.js';
import { FakeDecider, FakeInjectionGuard, FakeLanguageModel } from './fake-ai.js';
import { HttpDecider } from './http-decider.js';
import { HttpInjectionGuard } from './http-injection-guard.js';
import { HttpLanguageModel, type HttpLanguageModelOptions } from './http-language-model.js';
import type { InjectionGuard } from './injection-guard.js';
import type { LanguageModel } from './language-model.js';
import { InjectionGuardWithBackup, LanguageModelWithBackup } from './model-backup.js';

export interface ModelConnection {
  /** With its backup behind: whoever asks does not know which one answered. */
  model: LanguageModel;
  decider: Decider;
  injectionGuard: InjectionGuard;
}

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DECISIONS_URL = 'https://openrouter.ai/api/v1/decisions';

/**
 * OpenRouter also sends requests to Groq, that is what just failed. And what the customer writes
 * does not go to whoever keeps it (D-121).
 */
const ROUTING = { provider: { ignore: ['groq'], data_collection: 'deny' } };

/** Where each provider answers as the agent. The comparison of models asks them in the same way. */
export const AGENT_PROVIDERS = {
  groq: { url: GROQ_URL },
  openrouter: { url: OPENROUTER_URL, extra: ROUTING },
} satisfies Record<string, Pick<HttpLanguageModelOptions, 'url' | 'extra'>>;

/** The models of the agent, or fake ones if a setting is missing. Not in production (D-30). */
export function connectModels(
  config: AppConfig,
  logger: AppLogger,
  tally: CallTally,
  clock: Clock = new SystemClock(),
): ModelConnection {
  const {
    GROQ_API_KEY,
    OPENROUTER_API_KEY,
    AGENT_MODEL,
    AGENT_FALLBACK_MODEL,
    DECIDER_MODEL,
    INJECTION_GUARD_MODEL,
  } = config;
  if (
    GROQ_API_KEY &&
    OPENROUTER_API_KEY &&
    AGENT_MODEL &&
    AGENT_FALLBACK_MODEL &&
    DECIDER_MODEL &&
    INJECTION_GUARD_MODEL
  ) {
    const counted = (options: HttpLanguageModelOptions) =>
      new CountedLanguageModel(new HttpLanguageModel(options), tally);
    const decider = new HttpDecider({
      url: DECISIONS_URL,
      apiKey: OPENROUTER_API_KEY,
      model: DECIDER_MODEL,
    });
    return {
      model: new LanguageModelWithBackup(
        {
          provider: 'groq',
          model: counted({ ...AGENT_PROVIDERS.groq, apiKey: GROQ_API_KEY, model: AGENT_MODEL }),
        },
        {
          provider: 'openrouter',
          model: counted({
            ...AGENT_PROVIDERS.openrouter,
            apiKey: OPENROUTER_API_KEY,
            model: AGENT_FALLBACK_MODEL,
          }),
        },
        { clock, logger },
      ),
      decider,
      injectionGuard: new InjectionGuardWithBackup(
        new HttpInjectionGuard({
          url: GROQ_URL,
          apiKey: GROQ_API_KEY,
          model: INJECTION_GUARD_MODEL,
        }),
        decider,
        logger,
      ),
    };
  }
  logger.warn('Falta configurar los modelos: el bot responde siempre un texto de prueba');
  return {
    model: new FakeLanguageModel(),
    decider: new FakeDecider(),
    injectionGuard: new FakeInjectionGuard(),
  };
}
