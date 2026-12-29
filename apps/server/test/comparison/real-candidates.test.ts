import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { connectRealAgent, connectRealTranscriber } from './real-candidates.js';

const KEYS = { GROQ_API_KEY: 'groq-key-value', OPENROUTER_API_KEY: 'openrouter-key-value' };

describe('the real candidates', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const recordFetch = () => {
    const calls: { url: unknown; key: string | null; body: unknown }[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, request) => {
      const key = new Headers(request?.headers).get('Authorization');
      calls.push({ url, key, body: request?.body });
      return Promise.resolve(new Response('{}', { status: 403 }));
    });
    return calls;
  };

  it('asks each provider as the bot does: nobody keeps what a customer wrote', async () => {
    const calls = recordFetch();

    for (const provider of ['groq', 'openrouter'] as const) {
      await connectRealAgent({ name: 'x', provider, model: 'uno', price: null }, KEYS).reply({
        ...{ instructions: '', messages: [], tools: [] },
        ...{ maxOutputTokens: 300, timeoutMs: 1_000 },
      });
    }

    expect(calls.map(({ url, key }) => [url, key])).toEqual([
      ['https://api.groq.com/openai/v1/chat/completions', 'Bearer groq-key-value'],
      ['https://openrouter.ai/api/v1/chat/completions', 'Bearer openrouter-key-value'],
    ]);
    expect(JSON.parse(calls[0]?.body as string)).not.toHaveProperty('provider');
    expect(JSON.parse(calls[1]?.body as string)).toMatchObject({
      model: 'uno',
      provider: { data_collection: 'deny' },
    });
  });

  it('sends each voice note to the provider and the model of the candidate', async () => {
    const calls = recordFetch();

    for (const provider of ['groq', 'openrouter'] as const) {
      await connectRealTranscriber(
        { name: 'x', provider, model: 'oido', pricePerMinute: null },
        KEYS,
      ).transcribe({ content: new Uint8Array(1), mimeType: 'audio/ogg', timeoutMs: 1_000 });
    }

    expect(calls.map(({ url, key }) => [url, key])).toEqual([
      ['https://api.groq.com/openai/v1/audio/transcriptions', 'Bearer groq-key-value'],
      ['https://openrouter.ai/api/v1/audio/transcriptions', 'Bearer openrouter-key-value'],
    ]);
    expect((calls[0]?.body as FormData).get('model')).toBe('oido');
  });
});
