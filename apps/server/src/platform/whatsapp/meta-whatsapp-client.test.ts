import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { FakeGraphApi, type GraphFailure } from '../../../test/support/meta/fake-graph-api.js';
import { MEDIA_SIZE_LIMIT_BYTES } from '../config/limits.js';
import type { ExternalFailure } from '../external/external-result.js';
import { MetaWhatsAppClient } from './meta-whatsapp-client.js';
import type { MediaRequest, WhatsAppClient } from './whatsapp-client.js';

const TOKEN = 'fake-token';

describe('MetaWhatsAppClient', () => {
  let graph: FakeGraphApi;
  let url: string;
  let client: WhatsAppClient;

  beforeEach(async () => {
    graph = new FakeGraphApi({ accessToken: TOKEN });
    url = await graph.start();
    client = new MetaWhatsAppClient({ apiUrl: url, apiVersion: 'v24.0' });
  });

  afterEach(async () => {
    await graph.stop();
  });

  const send = (changes: { accessToken?: string; to?: string; timeoutMs?: number } = {}) =>
    client.sendText({
      phoneNumberId: '1001',
      accessToken: TOKEN,
      to: '570000000001',
      text: 'Hola, ¿qué quieres pedir?\n1. Hamburguesa',
      timeoutMs: 1_000,
      ...changes,
    });

  it('sends the text from the number of the restaurant and returns the id of Meta', async () => {
    const result = await send();

    expect(graph.sent).toEqual([
      {
        id: expect.any(String),
        phoneNumberId: '1001',
        to: '570000000001',
        text: 'Hola, ¿qué quieres pedir?\n1. Hamburguesa',
      },
    ]);
    expect(result).toEqual({ ok: true, value: { messageId: graph.sent[0]?.id } });
    expect(graph.calls).toEqual(['POST /v24.0/1001/messages']);
  });

  it('accepts an address that ends with a slash', async () => {
    client = new MetaWhatsAppClient({ apiUrl: `${url}/`, apiVersion: 'v24.0' });

    expect(await send()).toMatchObject({ ok: true });
    expect(graph.calls).toEqual(['POST /v24.0/1001/messages']);
  });

  it.each<[string, { status: number; code: number }, ExternalFailure]>([
    ['a 429', { status: 429, code: 1 }, { reason: 'rate_limited' }],
    ['a 5xx', { status: 500, code: 1 }, { reason: 'unavailable' }],
    ['a limit that comes with a 400', { status: 400, code: 130429 }, { reason: 'rate_limited' }],
    ['the limit for one customer', { status: 400, code: 131056 }, { reason: 'rate_limited' }],
    ['the limit of the app', { status: 400, code: 4 }, { reason: 'rate_limited' }],
    ['the limit of the account', { status: 400, code: 80007 }, { reason: 'rate_limited' }],
    ['the limit for complaints', { status: 400, code: 131048 }, { reason: 'rate_limited' }],
    ['an outage with a 400', { status: 400, code: 131016 }, { reason: 'unavailable' }],
    ['an unknown error with a 400', { status: 400, code: 131000 }, { reason: 'unavailable' }],
    ['an overload with a 400', { status: 400, code: 2 }, { reason: 'unavailable' }],
    ['a number in maintenance', { status: 400, code: 131057 }, { reason: 'unavailable' }],
    [
      'the window of 24 hours, also with a 500',
      { status: 500, code: 131047 },
      { reason: 'rejected', code: '131047' },
    ],
    [
      'a number without WhatsApp',
      { status: 400, code: 131026 },
      { reason: 'rejected', code: '131026' },
    ],
    ['any other refusal', { status: 403, code: 131031 }, { reason: 'rejected', code: '131031' }],
  ])('tells %s apart', async (_name, error, failure) => {
    graph.failNext(error);

    expect(await send()).toEqual({ ok: false, failure });
  });

  it('is refused with a token that is not valid', async () => {
    expect(await send({ accessToken: 'other' })).toEqual({
      ok: false,
      failure: { reason: 'rejected', code: '190' },
    });
  });

  it('is refused, with the status as its code, when the error is not the one of Meta', async () => {
    graph.failNext({ status: 403, code: null });

    expect(await send()).toEqual({ ok: false, failure: { reason: 'rejected', code: 'http_403' } });
  });

  it('does not take for sent an answer that it cannot read', async () => {
    graph.failNext('invalid_response');

    expect(await send()).toEqual({ ok: false, failure: { reason: 'invalid_response' } });
  });

  it.each(['timeout', 'half_answer'] as const)('does not wait forever: %s', async (failure) => {
    graph.failNext(failure);

    expect(await send({ timeoutMs: 100 })).toEqual({ ok: false, failure: { reason: 'timeout' } });
  });

  it('does not call without time left', async () => {
    expect(await send({ timeoutMs: 0 })).toEqual({ ok: false, failure: { reason: 'timeout' } });
    expect(graph.calls).toEqual([]);
  });

  it('is unavailable without a connection', async () => {
    const unused = new FakeGraphApi({ accessToken: TOKEN });
    client = new MetaWhatsAppClient({ apiUrl: await unused.start(), apiVersion: 'v24.0' });
    await unused.stop();

    expect(await send()).toEqual({ ok: false, failure: { reason: 'unavailable' } });
  });

  describe('downloadMedia', () => {
    const VOICE_NOTE = { content: Buffer.from('OggS\u0000'), mimeType: 'audio/ogg; codecs=opus' };
    const download = (changes: Partial<MediaRequest> = {}) =>
      client.downloadMedia({
        mediaId: 'media-1',
        accessToken: TOKEN,
        timeoutMs: 1_000,
        ...changes,
      });

    beforeEach(() => {
      graph.putMedia('media-1', VOICE_NOTE);
    });

    it('asks where the file is, and brings it', async () => {
      expect(await download()).toEqual({
        ok: true,
        value: { content: new Uint8Array(VOICE_NOTE.content), mimeType: VOICE_NOTE.mimeType },
      });
      expect(graph.calls).toEqual(['GET /v24.0/media-1', 'GET /files/media-1']);
    });

    it('is refused when Meta does not have it', async () => {
      expect(await download({ mediaId: 'media-2' })).toEqual({
        ok: false,
        failure: { reason: 'rejected', code: '100' },
      });
    });

    it('does not let the id reach another address', async () => {
      await download({ mediaId: '../1001/messages' });

      expect(graph.calls).toEqual(['GET /v24.0/..%2F1001%2Fmessages']);
    });

    it('does not download one that Meta says is too large', async () => {
      graph.putMedia('media-1', { ...VOICE_NOTE, announcedBytes: MEDIA_SIZE_LIMIT_BYTES + 1 });

      expect(await download()).toEqual({
        ok: false,
        failure: { reason: 'rejected', code: 'too_large' },
      });
      expect(graph.calls).toEqual(['GET /v24.0/media-1']);
    });

    it('stops one that is larger than what Meta said', async () => {
      const content = Buffer.alloc(MEDIA_SIZE_LIMIT_BYTES + 1);
      graph.putMedia('media-1', { ...VOICE_NOTE, content, announcedBytes: 5 });

      expect(await download({ timeoutMs: 10_000 })).toEqual({
        ok: false,
        failure: { reason: 'rejected', code: 'too_large' },
      });
    });

    it.each<[string, GraphFailure, ExternalFailure]>([
      ['an outage', { status: 500, code: 1 }, { reason: 'unavailable' }],
      ['a limit', { status: 400, code: 130429 }, { reason: 'rate_limited' }],
      ['an answer that it cannot read', 'invalid_response', { reason: 'invalid_response' }],
      ['no answer', 'timeout', { reason: 'timeout' }],
    ])('tells %s apart', async (_name, error, failure) => {
      graph.failNext(error);

      expect(await download({ timeoutMs: 200 })).toEqual({ ok: false, failure });
    });

    it('tells apart what fails when the file is on its way', async () => {
      graph.failSecond({ status: 503, code: null });

      expect(await download()).toEqual({ ok: false, failure: { reason: 'unavailable' } });
    });

    it('gives both calls one limit', async () => {
      graph.delayNext(500);
      graph.failSecond('timeout');
      const startedAt = performance.now();

      expect(await download({ timeoutMs: 700 })).toEqual({
        ok: false,
        failure: { reason: 'timeout' },
      });
      expect(performance.now() - startedAt).toBeLessThan(1_100);
    });

    it('does not call without time left', async () => {
      expect(await download({ timeoutMs: 0 })).toEqual({
        ok: false,
        failure: { reason: 'timeout' },
      });
      expect(graph.calls).toEqual([]);
    });
  });
});
