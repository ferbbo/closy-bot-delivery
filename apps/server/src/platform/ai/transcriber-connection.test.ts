import { describe, expect, it } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { AppConfig } from '../config/app-config.js';
import { FakeTranscriber } from './fake-ai.js';
import { connectTranscriber } from './transcriber-connection.js';
import { TranscriberWithBackup } from './transcriber-providers.js';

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

  it('has a backup when everything is configured', () => {
    const { logger, records } = recordingLogger();

    expect(connectTranscriber(CONFIGURED, logger)).toBeInstanceOf(TranscriberWithBackup);
    expect(records).toEqual([]);
  });
});
