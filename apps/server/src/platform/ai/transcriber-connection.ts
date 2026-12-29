import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import { type CallTally, CountedTranscriber } from './call-tally.js';
import { FakeTranscriber } from './fake-ai.js';
import { HttpTranscriber, TranscriberWithBackup } from './transcriber-providers.js';
import type { Transcriber } from './transcriber.js';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/audio/transcriptions';
const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

/** Of Groq. It is not configured: it only answers when the first one fails (D-116). */
const BACKUP_MODEL = 'whisper-large-v3';

/** The transcriber and its backup, or a fake one if a setting is missing. Not in production (D-30). */
export function connectTranscriber(
  config: AppConfig,
  logger: AppLogger,
  tally: CallTally,
): Transcriber {
  const { OPENROUTER_API_KEY, GROQ_API_KEY, TRANSCRIBER_MODEL } = config;
  if (OPENROUTER_API_KEY && GROQ_API_KEY && TRANSCRIBER_MODEL) {
    const counted = (options: ConstructorParameters<typeof HttpTranscriber>[0]) =>
      new CountedTranscriber(new HttpTranscriber(options), tally);
    return new TranscriberWithBackup(
      {
        provider: 'openrouter',
        transcriber: counted({
          url: OPENROUTER_URL,
          apiKey: OPENROUTER_API_KEY,
          model: TRANSCRIBER_MODEL,
        }),
      },
      {
        provider: 'groq',
        transcriber: counted({
          url: GROQ_URL,
          apiKey: GROQ_API_KEY,
          model: BACKUP_MODEL,
        }),
      },
      logger,
    );
  }
  logger.warn('Falta configurar el transcriptor: toda nota de voz da el mismo texto de prueba');
  return new FakeTranscriber();
}
