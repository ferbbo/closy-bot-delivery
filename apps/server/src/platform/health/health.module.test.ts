import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { HealthModule } from './health.module.js';

describe('GET /health', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [HealthModule.forProcess('worker')],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers with the name of the process', async () => {
    const response = await fetch(`${await app.getUrl()}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', process: 'worker' });
  });
});
