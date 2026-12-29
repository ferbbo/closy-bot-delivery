import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { AppConfig } from '../config/app-config.js';
import { connectOpsChannel, FakeOpsChannel, WebhookOpsChannel } from './ops-channel.js';

const URL = 'https://chat.example.com/hooks/secret';

describe('WebhookOpsChannel', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const answer = (status: number) =>
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status }));

  it('sends the text the way Slack reads it', async () => {
    const fetch = answer(200);

    expect(await new WebhookOpsChannel(URL).send({ text: 'Algo pasa', timeoutMs: 1_000 })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(fetch).toHaveBeenCalledWith(
      URL,
      expect.objectContaining({ method: 'POST', body: '{"text":"Algo pasa"}' }),
    );
  });

  it('says that it did not arrive', async () => {
    answer(404);

    expect(
      await new WebhookOpsChannel(URL).send({ text: 'Algo pasa', timeoutMs: 1_000 }),
    ).toMatchObject({ ok: false, failure: { reason: 'rejected', code: 'http_404' } });
  });
});

describe('connectOpsChannel', () => {
  const config: AppConfig = { NODE_ENV: 'development', PORT: 3000, LOG_LEVEL: 'info' };

  it('without an address, it says that the notices stay in the logs', () => {
    const { logger, records } = recordingLogger();

    expect(connectOpsChannel(config, logger)).toBeInstanceOf(FakeOpsChannel);
    expect(records).toMatchObject([{ level: 'warn' }]);
    expect(connectOpsChannel({ ...config, ALERTS_WEBHOOK_URL: URL }, logger)).toBeInstanceOf(
      WebhookOpsChannel,
    );
    expect(records).toHaveLength(1);
  });
});
