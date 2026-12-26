import type { ExternalResult, TimeLimited } from '../external/external-result.js';

export interface TranscriptionRequest extends TimeLimited {
  content: Uint8Array;
  mimeType: string;
}

export abstract class Transcriber {
  /** Spanish speech to text. An audio without words gives an empty text. */
  abstract transcribe(request: TranscriptionRequest): Promise<ExternalResult<{ text: string }>>;
}
