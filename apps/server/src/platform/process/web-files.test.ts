import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { serveWeb } from './web-files.js';

@Controller('api/example')
class ExampleController {
  @Get()
  answer(): string {
    return 'de la API';
  }
}

describe('web of the panel, served by the api', () => {
  let root: string;
  let app: NestExpressApplication;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'web-'));
    await mkdir(join(root, 'dist', 'assets'), { recursive: true });
    await writeFile(join(root, 'dist', 'index.html'), '<title>Panel</title>');
    await writeFile(join(root, 'dist', 'admin.html'), '<title>Administración</title>');
    await writeFile(join(root, 'dist', 'assets', 'index-a1b2.js'), 'export {};');
    await writeFile(join(root, 'dist', '.env'), 'secreto');
    await writeFile(join(root, 'afuera.txt'), 'secreto');
    const module = await Test.createTestingModule({ controllers: [ExampleController] }).compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
  });

  afterEach(async () => {
    await app.close();
    await rm(root, { recursive: true });
  });

  const start = async () => {
    const isServed = serveWeb(app, join(root, 'dist'));
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    return { isServed, get: (path: string) => fetch(url + path) };
  };

  it('gives the page, which is never kept, and its files, which never change', async () => {
    const { isServed, get } = await start();

    expect(isServed).toBe(true);
    const page = await get('/');
    expect(await page.text()).toBe('<title>Panel</title>');
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('cache-control')).toBe('no-cache');
    const file = await get('/assets/index-a1b2.js');
    expect(file.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('gives the page of the administration by its name', async () => {
    const { get } = await start();

    const page = await get('/admin');
    expect(await page.text()).toBe('<title>Administración</title>');
    expect(page.headers.get('cache-control')).toBe('no-cache');
  });

  it('leaves the rest to the API, and gives nothing from outside its folder', async () => {
    const { get } = await start();

    expect(await (await get('/api/example')).text()).toBe('de la API');
    for (const path of ['/no-existe', '/..%2fafuera.txt', '/.env', '/assets/']) {
      const response = await get(path);
      expect({ path, status: response.status }).toEqual({ path, status: 404 });
      expect(await response.text()).not.toContain('secreto');
    }
  });

  it('works without the web, as in local before compiling it', async () => {
    await rm(join(root, 'dist'), { recursive: true });
    const { isServed, get } = await start();

    expect(isServed).toBe(false);
    expect((await get('/')).status).toBe(404);
    expect((await get('/api/example')).status).toBe(200);
  });
});
