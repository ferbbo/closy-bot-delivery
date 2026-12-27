import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import { notBuiltYet } from '../not-built-yet.js';
import { FakeTranscriber } from './fake-ai.js';
import { Transcriber } from './transcriber.js';

/** Holds the place of the real one until M2.2 writes it. */
class PendingTranscriber extends Transcriber {
  transcribe = notBuiltYet('El transcriptor todavía no existe: lo implementa M2.2');
}

/** The transcriber and its backup, or a fake one if a setting is missing. Not in production (D-30). */
export function connectTranscriber(config: AppConfig, logger: AppLogger): Transcriber {
  const { OPENROUTER_API_KEY, GROQ_API_KEY, TRANSCRIBER_MODEL } = config;
  if (OPENROUTER_API_KEY && GROQ_API_KEY && TRANSCRIBER_MODEL) {
    return new PendingTranscriber();
  }
  logger.warn('Falta configurar el transcriptor: toda nota de voz da el mismo texto de prueba');
  return new FakeTranscriber();
}
