import { CallTally } from '../../../src/platform/ai/call-tally.js';
import type { Decider } from '../../../src/platform/ai/decider.js';
import type { InjectionGuard } from '../../../src/platform/ai/injection-guard.js';
import type { LanguageModel } from '../../../src/platform/ai/language-model.js';
import { FakeDecider, FakeInjectionGuard } from '../../../src/platform/ai/fake-ai.js';
import { connectModels } from '../../../src/platform/ai/model-connection.js';
import { type AppConfig, parseAppConfig } from '../../../src/platform/config/app-config.js';
import { SystemClock } from '../../../src/platform/clock/clock.js';
import type { AppLogger } from '../../../src/platform/logging/app-logger.js';

/** `pnpm test:conversations:real`: the same conversations, with the models of `.env`. */
export const USES_REAL_MODELS = process.env.CONVERSATIONS_MODEL === 'real';

const REQUIRED = [
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'AGENT_MODEL',
  'AGENT_FALLBACK_MODEL',
  'DECIDER_MODEL',
  'INJECTION_GUARD_MODEL',
] as const;

export interface TurnModels {
  /** Null when each test writes the part of the model. */
  model: LanguageModel | null;
  decider: Decider;
  injectionGuard: InjectionGuard;
}

export type RealModelsConfig = AppConfig & Record<(typeof REQUIRED)[number], string>;

/** What the real models need, or an error that says what is missing in `.env`. */
export function realModelsConfig(): RealModelsConfig {
  const parsed = parseAppConfig({ ...process.env, NODE_ENV: 'test' });
  if (!parsed.ok) {
    throw new Error(`La configuración de .env no es válida: ${parsed.problems.join(', ')}`);
  }
  const missing = REQUIRED.filter((name) => parsed.config[name] === undefined);
  if (missing.length > 0) {
    // Without this, the fake ones would answer and the result would look like the real one.
    throw new Error(`Falta configurar los modelos reales en .env: ${missing.join(', ')}`);
  }
  return parsed.config as RealModelsConfig;
}

export function modelsForConversations(logger: AppLogger): TurnModels {
  if (!USES_REAL_MODELS) {
    // They suspect nothing and confirm nothing: what remains is the code.
    return { model: null, decider: new FakeDecider(), injectionGuard: new FakeInjectionGuard() };
  }
  return connectModels(realModelsConfig(), logger.for('Models'), new CallTally(new SystemClock()));
}
