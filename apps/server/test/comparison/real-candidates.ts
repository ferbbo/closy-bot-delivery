import { HttpLanguageModel } from '../../src/platform/ai/http-language-model.js';
import type { LanguageModel } from '../../src/platform/ai/language-model.js';
import { AGENT_PROVIDERS } from '../../src/platform/ai/model-connection.js';
import { TRANSCRIBER_URLS } from '../../src/platform/ai/transcriber-connection.js';
import { HttpTranscriber } from '../../src/platform/ai/transcriber-providers.js';
import type { Transcriber } from '../../src/platform/ai/transcriber.js';
import type { RealModelsConfig } from '../conversations/support/models.js';
import type { AgentCandidate, TranscriberCandidate } from './comparison-folder.js';

type Keys = Pick<RealModelsConfig, 'GROQ_API_KEY' | 'OPENROUTER_API_KEY'>;

/** As the bot asks it, but without a backup: it would answer for the one that is compared. */
export function connectRealAgent({ provider, model }: AgentCandidate, keys: Keys): LanguageModel {
  return new HttpLanguageModel({
    ...AGENT_PROVIDERS[provider],
    apiKey: keyOf(provider, keys),
    model,
  });
}

export function connectRealTranscriber(
  { provider, model }: TranscriberCandidate,
  keys: Keys,
): Transcriber {
  return new HttpTranscriber({
    url: TRANSCRIBER_URLS[provider],
    apiKey: keyOf(provider, keys),
    model,
  });
}

function keyOf(provider: AgentCandidate['provider'], keys: Keys): string {
  return provider === 'groq' ? keys.GROQ_API_KEY : keys.OPENROUTER_API_KEY;
}
