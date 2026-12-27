import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { FakeGraphApi } from './fake-graph-api.js';

const TOKEN = 'fake-token';
const MESSAGE = {
  messaging_product: 'whatsapp',
  to: '570000000001',
  type: 'text',
  text: { body: 'Hola' },
};

describe('FakeGraphApi', () => {
  let graph: FakeGraphApi;
  let url: string;

  const send = (body: unknown, { token = TOKEN, timeoutMs = 1_000 } = {}) =>
    fetch(`${url}/v1/1001/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  const get = (address: string) =>
    fetch(address, { headers: { Authorization: `Bearer ${TOKEN}` } });

  beforeEach(async () => {
    graph = new FakeGraphApi({ accessToken: TOKEN });
    url = await graph.start();
  });

  afterEach(async () => {
    await graph.stop();
  });

  it('accepts a text and remembers it', async () => {
    const first = (await (await send(MESSAGE)).json()) as { messages: { id: string }[] };
    const second = (await (await send(MESSAGE)).json()) as { messages: { id: string }[] };

    expect(graph.sent).toEqual([
      { id: first.messages[0]?.id, phoneNumberId: '1001', to: MESSAGE.to, text: 'Hola' },
      { id: second.messages[0]?.id, phoneNumberId: '1001', to: MESSAGE.to, text: 'Hola' },
    ]);
    expect(first.messages[0]?.id).not.toBe(second.messages[0]?.id);
  });

  it.each([
    ['no recipient', { ...MESSAGE, to: '' }],
    ['a recipient with symbols', { ...MESSAGE, to: '+57 000' }],
    ['an empty text', { ...MESSAGE, text: { body: ' ' } }],
    ['another product', { ...MESSAGE, messaging_product: 'sms' }],
    ['a type that the bot does not send', { ...MESSAGE, type: 'template' }],
  ])('refuses a message with %s', async (_name, body) => {
    const response = await send(body);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 100 } });
    expect(graph.sent).toEqual([]);
  });

  it('refuses a token that is not the one of the restaurant', async () => {
    const response = await send(MESSAGE, { token: 'other' });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 190 } });
  });

  it('gives a file in two steps, as Meta does', async () => {
    graph.putMedia('media-1', { content: Buffer.from('OggS'), mimeType: 'audio/ogg' });

    const media = (await (await get(`${url}/v1/media-1`)).json()) as { url: string };
    const file = await get(media.url);

    expect(media).toMatchObject({ id: 'media-1', mime_type: 'audio/ogg', file_size: 4 });
    expect(file.headers.get('content-type')).toBe('audio/ogg');
    expect(await file.text()).toBe('OggS');
    expect((await get(`${url}/v1/media-2`)).status).toBe(404);
    expect((await fetch(media.url)).status).toBe(401);
  });

  it.each([
    [429, 130429],
    [500, 1],
    [400, 131047],
  ])('fails the next call with a %i', async (status, code) => {
    graph.failNext({ status, code });

    const response = await send(MESSAGE);

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
    expect(graph.sent).toEqual([]);
    expect((await send(MESSAGE)).status).toBe(200);
  });

  it('answers something that is not JSON', async () => {
    graph.failNext('invalid_response');

    const response = await send(MESSAGE);

    expect(response.status).toBe(200);
    await expect(response.json()).rejects.toThrow('not valid JSON');
  });

  it('fails without the code of Meta, and tells what arrived', async () => {
    graph.failNext({ status: 502, code: null });

    const response = await send(MESSAGE);

    expect(response.status).toBe(502);
    await expect(response.json()).rejects.toThrow('not valid JSON');
    expect(graph.calls).toEqual(['POST /v1/1001/messages']);
  });

  it('answers only a part, and still stops', async () => {
    graph.failNext('half_answer');

    const response = await send(MESSAGE, { timeoutMs: 50 });

    expect(response.status).toBe(200);
    await expect(response.json()).rejects.toThrow('timeout');
  });

  it('never answers, and still stops', async () => {
    graph.failNext('timeout');

    await expect(send(MESSAGE, { timeoutMs: 50 })).rejects.toThrow('timeout');
    expect(graph.sent).toEqual([]);
  });
});
