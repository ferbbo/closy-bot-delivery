import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from '@jest/globals';
import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { protectBrowser } from './security-headers.js';
import { serveWeb } from './web-files.js';

@Controller('api/example')
class ExampleController {
  @Get()
  answer(): string {
    return 'de la API';
  }
}

describe('protectBrowser', () => {
  let app: NestExpressApplication;
  let web: string;

  const start = async (isProduction: boolean) => {
    web = await mkdtemp(join(tmpdir(), 'web-'));
    await writeFile(join(web, 'index.html'), '<title>Panel</title>');
    const module = await Test.createTestingModule({ controllers: [ExampleController] }).compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
    protectBrowser(app, { filesOrigin: 'https://closy.bucket.example', isProduction });
    serveWeb(app, web);
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    return async (path: string) => (await fetch(url + path)).headers;
  };

  afterEach(async () => {
    await app.close();
    await rm(web, { recursive: true });
  });

  it.each(['/', '/api/example', '/no-existe'])(
    'covers everything the api gives: %s',
    async (path) => {
      const headers = await (await start(true))(path);

      expect(headers.get('strict-transport-security')).toBe('max-age=31536000');
      expect(headers.get('x-frame-options')).toBe('DENY');
      expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    },
  );

  it('only runs its own code, and only shows the files of the bucket', async () => {
    const policy = (await (await start(true))('/')).get('content-security-policy') ?? '';
    const directives = new Map(
      policy.split('; ').map((directive) => {
        const [name = '', ...sources] = directive.split(' ');
        return [name, sources];
      }),
    );

    expect(directives.get('default-src')).toEqual(["'none'"]);
    expect(directives.get('script-src')).toEqual(["'self'"]);
    expect(directives.get('connect-src')).toEqual(["'self'"]);
    expect(directives.get('img-src')).toEqual(["'self'", 'https://closy.bucket.example']);
    expect(directives.get('media-src')).toEqual(['https://closy.bucket.example']);
  });

  it('does not ask for HTTPS outside production, where there is none', async () => {
    const headers = await (await start(false))('/');

    expect(headers.has('strict-transport-security')).toBe(false);
    expect(headers.has('content-security-policy')).toBe(true);
  });
});
