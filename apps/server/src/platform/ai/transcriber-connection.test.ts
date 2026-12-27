import { describe, expect, it } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { AppConfig } from '../config/app-config.js';
import { FakeTranscriber } from './fake-ai.js';
import { connectTranscriber } from './transcriber-connection.js';

const CONFIGURED: AppConfig = {
  NODE_ENV: 'development',
  PORT: 3000,
  LOG_LEVEL: 'info',
  OPENROUTER_API_KEY: 'openrouter-key-value',
  GROQ_API_KEY: 'groq-key-value',
  TRANSCRIBER_MODEL: 'transcriber',
};

describe('connectTranscriber', () => {
  it.each(['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'TRANSCRIBER_MODEL'] as const)(
    'simulates the transcriptions without %s, and says so',
    (missing) => {
      const { logger, records } = recordingLogger();

      expect(connectTranscriber({ ...CONFIGURED, [missing]: undefined }, logger)).toBeInstanceOf(
        FakeTranscriber,
      );
      expect(records).toMatchObject([{ level: 'warn' }]);
    },
  );

  it('does not use the fake one when everything is configured', async () => {
    const { logger, records } = recordingLogger();
    const transcriber = connectTranscriber(CONFIGURED, logger);

    expect(transcriber).not.toBeInstanceOf(FakeTranscriber);
    expect(records).toEqual([]);
    // Until M2.2.
    await expect(
      transcriber.transcribe({
        content: new Uint8Array(),
        mimeType: 'audio/ogg',
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow('El transcriptor todavía no existe: lo implementa M2.2');
  });
});
