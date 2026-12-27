import { z } from 'zod';

import type { ExternalResult } from '../external/external-result.js';
import { callHttp, failureOfStatus, readJson } from '../external/http-call.js';
import type { AppLogger } from '../logging/app-logger.js';
import { Transcriber, type TranscriptionRequest } from './transcriber.js';

/** Of the time there is, what the first one gets. The rest is for the backup (D-116). */
const PRIMARY_SHARE = 0.6;

// Postgres does not store that character.
const answerSchema = z.object({
  text: z.string().transform((text) => text.replaceAll('\u0000', '').trim()),
});

/**
 * The transcriptions of OpenAI, that OpenRouter and Groq offer with the same form.
 * https://openrouter.ai/docs/guides/overview/multimodal/stt
 * https://console.groq.com/docs/speech-to-text
 */
export class HttpTranscriber extends Transcriber {
  constructor(private readonly options: { url: string; apiKey: string; model: string }) {
    super();
  }

  async transcribe({
    content,
    mimeType,
    timeoutMs,
  }: TranscriptionRequest): Promise<ExternalResult<{ text: string }>> {
    const { url, apiKey, model } = this.options;
    const form = new FormData();
    // They read the format from the name. Only voice notes in OGG get here (D-117).
    form.append('file', new Blob([new Uint8Array(content)], { type: mimeType }), 'voice.ogg');
    form.append('model', model);
    form.append('language', 'es');
    const result = await callHttp(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      timeoutMs,
    });
    if (!result.ok) {
      return result;
    }
    const { status } = result.value;
    if (status < 200 || status > 299) {
      return { ok: false, failure: failureOfStatus(status) };
    }
    const answer = answerSchema.safeParse(readJson(result.value));
    return answer.success
      ? { ok: true, value: answer.data }
      : { ok: false, failure: { reason: 'invalid_response' } };
  }
}

export interface NamedTranscriber {
  /** For the logs. */
  provider: string;
  transcriber: Transcriber;
}

/** Any failure of the first one goes to the backup: another provider may accept what it refused. */
export class TranscriberWithBackup extends Transcriber {
  constructor(
    private readonly primary: NamedTranscriber,
    private readonly backup: NamedTranscriber,
    private readonly logger: AppLogger,
  ) {
    super();
  }

  async transcribe(request: TranscriptionRequest): Promise<ExternalResult<{ text: string }>> {
    if (request.timeoutMs <= 0) {
      return { ok: false, failure: { reason: 'timeout' } };
    }
    const primaryMs = Math.ceil(request.timeoutMs * PRIMARY_SHARE);
    const result = await this.ask(this.primary, { ...request, timeoutMs: primaryMs });
    return result.ok
      ? result
      : this.ask(this.backup, { ...request, timeoutMs: request.timeoutMs - primaryMs });
  }

  private async ask({ provider, transcriber }: NamedTranscriber, request: TranscriptionRequest) {
    const result = await transcriber.transcribe(request);
    if (!result.ok) {
      const { failure } = result;
      this.logger.warn('Un transcriptor no respondió', {
        provider,
        reason: failure.reason === 'rejected' ? failure.code : failure.reason,
      });
    }
    return result;
  }
}
