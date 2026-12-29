import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { FakeClock } from '../clock/fake-clock.js';
import { signHeaders } from './aws-signature.js';
import { S3Bucket } from './s3-bucket.js';

const RESTAURANT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const KEYS = { region: 'auto', accessKeyId: 'bucket-id', secretAccessKey: 'bucket-key' };
const AT = '2026-12-28T00:30:00Z';

interface Received {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

describe('S3Bucket', () => {
  let server: Server;
  let endpoint: string;
  let status: number;
  let received: Received[];

  beforeEach(async () => {
    status = 200;
    received = [];
    server = createServer((request, response) => {
      void buffer(request).then((body) => {
        received.push({ method: request.method, url: request.url, headers: request.headers, body });
        response.writeHead(status).end();
      });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  });

  const bucketAt = (address: string) =>
    new S3Bucket({ endpoint: address, name: 'closy', ...KEYS }, new FakeClock(AT));
  const save = (timeoutMs = 5_000) =>
    bucketAt(endpoint).save({
      restaurantId: RESTAURANT,
      name: 'nota.ogg',
      content: new Uint8Array([0, 255, 7]),
      contentType: 'audio/ogg',
      timeoutMs,
    });

  it('says from where a browser opens its links', async () => {
    const bucket = bucketAt('https://storage.example.com');
    const url = await bucket.signedUrl({
      restaurantId: RESTAURANT,
      key: `restaurantes/${RESTAURANT}/nota.ogg`,
      expiresInSeconds: 60,
    });

    expect(bucket.origin).toBe('https://closy.storage.example.com');
    expect(new URL(url ?? '').origin).toBe(bucket.origin);
  });

  it('saves the file in the folder of its restaurant, signed', async () => {
    const key = `restaurantes/${RESTAURANT}/nota.ogg`;

    expect(await save()).toEqual({ ok: true, value: { key } });

    const url = new URL(`${endpoint}/closy/${key}`);
    const content = new Uint8Array([0, 255, 7]);
    const signed = signHeaders(
      { method: 'PUT', url, headers: { 'Content-Type': 'audio/ogg' }, content },
      KEYS,
      new Date(AT),
    );
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ method: 'PUT', url: url.pathname });
    expect(received[0]?.body).toEqual(Buffer.from(content));
    expect(received[0]?.headers).toMatchObject({
      host: url.host,
      'content-type': 'audio/ogg',
      'x-amz-date': '20261228T003000Z',
      authorization: signed.Authorization,
    });
  });

  it.each([
    [429, { reason: 'rate_limited' }],
    [503, { reason: 'unavailable' }],
    [403, { reason: 'rejected', code: 'http_403' }],
  ])('says why it did not save it: %i', async (answer, failure) => {
    status = answer;

    expect(await save()).toEqual({ ok: false, failure });
  });

  it('does not call without time left', async () => {
    expect(await save(0)).toEqual({ ok: false, failure: { reason: 'timeout' } });
    expect(received).toEqual([]);
  });

  it.each([
    ['https://bucket.example.com', `https://closy.bucket.example.com/restaurantes/`],
    ['https://bucket.example.com/', `https://closy.bucket.example.com/restaurantes/`],
    ['https://example.com/s3/', `https://closy.example.com/s3/restaurantes/`],
    ['http://localhost:9000', `http://closy.localhost:9000/restaurantes/`],
    // An address without a name cannot carry the one of the bucket.
    ['http://127.0.0.1:9000', `http://127.0.0.1:9000/closy/restaurantes/`],
    ['http://[::1]:9000', `http://[::1]:9000/closy/restaurantes/`],
  ])('D-115 links to a file in %s', async (address, start) => {
    const url = await bucketAt(address).signedUrl({
      restaurantId: RESTAURANT,
      key: `restaurantes/${RESTAURANT}/foto.jpg`,
      expiresInSeconds: 300,
    });

    expect(url).toContain(`${start}${RESTAURANT}/foto.jpg?X-Amz-Algorithm=`);
    expect(url).toContain('&X-Amz-Expires=300&');
    expect(url).not.toContain('bucket-key');
  });
});
