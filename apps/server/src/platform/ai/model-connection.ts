import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import { notBuiltYet } from '../not-built-yet.js';
import { Decider } from './decider.js';
import { FakeDecider, FakeInjectionGuard, FakeLanguageModel } from './fake-ai.js';
import { InjectionGuard } from './injection-guard.js';
import { LanguageModel } from './language-model.js';

export interface ModelConnection {
  /** With its backup behind: whoever asks does not know which one answered. */
  model: LanguageModel;
  decider: Decider;
  injectionGuard: InjectionGuard;
}

const pending = notBuiltYet('Los modelos todavía no existen: los implementa M4.2');

/** They hold the place of the real ones until M4.2 writes them. */
class PendingLanguageModel extends LanguageModel {
  reply = pending;
}

class PendingDecider extends Decider {
  decide = pending;
}

class PendingInjectionGuard extends InjectionGuard {
  assess = pending;
}

/** The models of the agent, or fake ones if a setting is missing. Not in production (D-30). */
export function connectModels(config: AppConfig, logger: AppLogger): ModelConnection {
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
    return {
      model: new PendingLanguageModel(),
      decider: new PendingDecider(),
      injectionGuard: new PendingInjectionGuard(),
    };
  }
  logger.warn('Falta configurar los modelos: el bot responde siempre un texto de prueba');
  return {
    model: new FakeLanguageModel(),
    decider: new FakeDecider(),
    injectionGuard: new FakeInjectionGuard(),
  };
}
