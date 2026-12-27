import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { ExternalFailure } from '../external/external-result.js';
import { FakeTranscriber } from './fake-ai.js';
import { HttpTranscriber, TranscriberWithBackup } from './transcriber-providers.js';

const REQUEST = {
  content: new Uint8Array([79, 103, 103]),
  mimeType: 'audio/ogg; codecs=opus',
  timeoutMs: 5_000,
};

describe('HttpTranscriber', () => {
  let server: Server;
  let transcriber: HttpTranscriber;
  let answer: { status: number; body: string };
  let received: { authorization: string | undefined; body: string }[];

  beforeEach(async () => {
    answer = { status: 200, body: '{"text":" Quiero unas papas ","usage":{"seconds":3}}' };
    received = [];
    server = createServer((request, response) => {
      void text(request).then((body) => {
        received.push({ authorization: request.headers.authorization, body });
        response.writeHead(answer.status).end(answer.body);
      });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    transcriber = new HttpTranscriber({
      url: `http://127.0.0.1:${port.toString()}/transcriptions`,
      apiKey: 'key-value',
      model: 'transcriber',
    });
  });

  afterEach(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  });

  it('sends the audio and returns what it says', async () => {
    expect(await transcriber.transcribe(REQUEST)).toEqual({
      ok: true,
      value: { text: 'Quiero unas papas' },
    });

    expect(received).toHaveLength(1);
    expect(received[0]?.authorization).toBe('Bearer key-value');
    const body = received[0]?.body.replaceAll('\r\n', '\n') ?? '';
    expect(body).toContain('name="model"\n\ntranscriber\n');
    expect(body).toContain('name="language"\n\nes\n');
    expect(body).toContain(
      'name="file"; filename="voice.ogg"\nContent-Type: audio/ogg; codecs=opus\n\nOgg\n',
    );
  });

  it('gives an empty text when there are no words', async () => {
    answer.body = '{"text":""}';

    expect(await transcriber.transcribe(REQUEST)).toEqual({ ok: true, value: { text: '' } });
  });

  it('takes out what Postgres does not store', async () => {
    answer.body = '{"text":"Ho\\u0000la"}';

    expect(await transcriber.transcribe(REQUEST)).toEqual({ ok: true, value: { text: 'Hola' } });
  });

  it.each<[number, string, ExternalFailure]>([
    [429, '{}', { reason: 'rate_limited' }],
    [502, '{}', { reason: 'unavailable' }],
    [402, '{}', { reason: 'rejected', code: 'http_402' }],
    [200, '{"error":{"code":502}}', { reason: 'invalid_response' }],
    [200, '<html></html>', { reason: 'invalid_response' }],
  ])('says why it did not transcribe it: %i %s', async (status, body, failure) => {
    answer = { status, body };

    expect(await transcriber.transcribe(REQUEST)).toEqual({ ok: false, failure });
  });

  it('does not call without time left', async () => {
    expect(await transcriber.transcribe({ ...REQUEST, timeoutMs: 0 })).toEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
    expect(received).toEqual([]);
  });
});

describe('TranscriberWithBackup', () => {
  const create = () => {
    const { logger, records } = recordingLogger();
    const primary = new FakeTranscriber();
    const backup = new FakeTranscriber();
    const transcriber = new TranscriberWithBackup(
      { provider: 'openrouter', transcriber: primary },
      { provider: 'groq', transcriber: backup },
      logger,
    );
    return { transcriber, primary, backup, records };
  };

  it('does not pay for the backup when the first one answers, also without words', async () => {
    const { transcriber, primary, backup, records } = create();
    primary.transcriptions.answerNext({ text: '' });

    expect(await transcriber.transcribe(REQUEST)).toEqual({ ok: true, value: { text: '' } });
    expect(backup.transcriptions.requests).toEqual([]);
    expect(records).toEqual([]);
  });

  it.each<ExternalFailure>([
    { reason: 'timeout' },
    { reason: 'unavailable' },
    { reason: 'rejected', code: 'http_402' },
  ])('asks the backup when the first one fails: $reason', async (failure) => {
    const { transcriber, primary, backup, records } = create();
    primary.transcriptions.failNext(failure);
    backup.transcriptions.answerNext({ text: 'Hola' });

    expect(await transcriber.transcribe(REQUEST)).toEqual({ ok: true, value: { text: 'Hola' } });
    expect(records).toMatchObject([
      {
        level: 'warn',
        provider: 'openrouter',
        reason: failure.reason === 'rejected' ? failure.code : failure.reason,
      },
    ]);
  });

  it('D-116 leaves time for the backup, and both fit in the limit', async () => {
    const { transcriber, primary, backup } = create();
    primary.transcriptions.failNext({ reason: 'timeout' });

    await transcriber.transcribe({ ...REQUEST, timeoutMs: 10_000 });

    expect(primary.transcriptions.requests).toMatchObject([{ timeoutMs: 6_000 }]);
    expect(backup.transcriptions.requests).toMatchObject([{ timeoutMs: 4_000 }]);
  });

  it('says what happened to the backup when both fail', async () => {
    const { transcriber, primary, backup, records } = create();
    primary.transcriptions.failNext({ reason: 'timeout' });
    backup.transcriptions.failNext({ reason: 'rate_limited' });

    expect(await transcriber.transcribe(REQUEST)).toEqual({
      ok: false,
      failure: { reason: 'rate_limited' },
    });
    expect(records).toMatchObject([
      { provider: 'openrouter', reason: 'timeout' },
      { provider: 'groq', reason: 'rate_limited' },
    ]);
  });

  it('blames nobody when there was no time left', async () => {
    const { transcriber, records } = create();

    expect(await transcriber.transcribe({ ...REQUEST, timeoutMs: 0 })).toEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
    expect(records).toEqual([]);
  });
});
