import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from '@jest/globals';

import { callHttp, failureOfStatus, readJson } from './http-call.js';

describe('callHttp', () => {
  let server: Server | undefined;

  afterEach(async () => {
    server?.closeAllConnections();
    server?.close();
    await (server && once(server, 'close'));
    server = undefined;
  });

  async function serve(handle: RequestListener): Promise<string> {
    server = createServer(handle).listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`;
  }

  it('returns the status, the type and the bytes, whatever the status is', async () => {
    const url = await serve((_request, response) => {
      response.writeHead(500, { 'Content-Type': 'audio/ogg' }).end(Buffer.from([0, 255, 7]));
    });

    expect(await callHttp(url, { timeoutMs: 5_000 })).toEqual({
      ok: true,
      value: { status: 500, contentType: 'audio/ogg', body: new Uint8Array([0, 255, 7]) },
    });
  });

  it('sends the method, the headers and the body', async () => {
    const url = await serve((request, response) => {
      request.pipe(response.writeHead(200, { 'Content-Type': request.headers['x-kind'] ?? '' }));
    });

    const answer = await callHttp(url, {
      method: 'POST',
      headers: { 'x-kind': 'text/plain' },
      body: 'hola',
      timeoutMs: 5_000,
    });

    expect(answer).toMatchObject({ value: { contentType: 'text/plain' } });
    expect(answer.ok && new TextDecoder().decode(answer.value.body)).toBe('hola');
  });

  it('fails without calling when there is no time left', async () => {
    let calls = 0;
    const url = await serve((_request, response) => {
      calls += 1;
      response.end();
    });

    expect(await callHttp(url, { timeoutMs: 0 })).toEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
    expect(calls).toBe(0);
  });

  it('counts the time to read the answer too', async () => {
    const url = await serve((_request, response) => {
      response.writeHead(200).write('medio');
    });

    expect(await callHttp(url, { timeoutMs: 100 })).toEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
  });

  it('says that nobody answers', async () => {
    const url = await serve(() => undefined);
    server?.close();
    await (server && once(server, 'close'));
    server = undefined;

    expect(await callHttp(url, { timeoutMs: 5_000 })).toEqual({
      ok: false,
      failure: { reason: 'unavailable' },
    });
  });

  it('does not follow a redirect, which could take the credentials elsewhere', async () => {
    const visited: string[] = [];
    const url = await serve((request, response) => {
      visited.push(request.url ?? '');
      response.writeHead(request.url === '/' ? 302 : 200, { Location: '/other' }).end();
    });

    expect(await callHttp(url, { timeoutMs: 5_000 })).toEqual({
      ok: false,
      failure: { reason: 'unavailable' },
    });
    expect(visited).toEqual(['/']);
  });

  it('refuses an answer larger than the limit, also if it does not announce its size', async () => {
    const url = await serve((_request, response) => {
      response.writeHead(200);
      response.write(Buffer.alloc(600));
      response.end(Buffer.alloc(600));
    });

    expect(await callHttp(url, { timeoutMs: 5_000, maximumBytes: 1_000 })).toEqual({
      ok: false,
      failure: { reason: 'rejected', code: 'too_large' },
    });
    expect(await callHttp(url, { timeoutMs: 5_000, maximumBytes: 1_200 })).toMatchObject({
      ok: true,
    });
  });
});

describe('readJson', () => {
  it('returns what it says, or undefined if it is not JSON', () => {
    const answer = (text: string) => ({
      status: 200,
      contentType: null,
      body: new TextEncoder().encode(text),
    });

    expect(readJson(answer('{"text":"sí"}'))).toEqual({ text: 'sí' });
    expect(readJson(answer('<html></html>'))).toBeUndefined();
  });
});

describe('failureOfStatus', () => {
  it.each([
    [429, { reason: 'rate_limited' }],
    [500, { reason: 'unavailable' }],
    [503, { reason: 'unavailable' }],
    [400, { reason: 'rejected', code: 'http_400' }],
    [404, { reason: 'rejected', code: 'http_404' }],
  ])('%s', (status, failure) => {
    expect(failureOfStatus(status)).toEqual(failure);
  });
});
