import type { IncomingMessage } from 'node:http';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Controller, HttpCode, Post, type RawBodyRequest, Req } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { configureHttp, HTTP_OPTIONS } from './http-app.js';

@Controller('echo')
class EchoController {
  @Post()
  @HttpCode(200)
  echo(@Req() request: RawBodyRequest<IncomingMessage>): string {
    return request.rawBody?.toString() ?? 'sin cuerpo crudo';
  }
}

describe('HTTP of the processes', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    const module = await Test.createTestingModule({ controllers: [EchoController] }).compile();
    app = module.createNestApplication<NestExpressApplication>(HTTP_OPTIONS);
    configureHttp(app);
    await app.listen(0, '127.0.0.1');
  });

  afterEach(async () => {
    await app.close();
  });

  const post = async (body: string) =>
    fetch(`${await app.getUrl()}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

  it('keeps the exact bytes received, which is what Meta signs', async () => {
    const body = '{ "b":1,\n "a": "\\u00f1" }';

    expect(await (await post(body)).text()).toBe(body);
  });

  it('accepts the largest webhook of Meta and refuses more', async () => {
    const megabytes = (count: number) =>
      JSON.stringify({ text: 'a'.repeat(count * 1_024 * 1_024) });

    expect((await post(megabytes(2.9))).status).toBe(200);
    expect((await post(megabytes(3.1))).status).toBe(413);
  });
});
