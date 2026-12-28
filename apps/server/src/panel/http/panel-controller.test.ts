import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Body, Get, Param, Post } from '@nestjs/common';
import { z } from 'zod';

import { type PanelApp, startPanelApp } from '../../../test/support/panel/panel-app.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import { PANEL_SESSION_MS } from '../../platform/config/limits.js';
import { Database } from '../../platform/database/database.js';
import type { StaffSession } from '../access/panel-access.js';
import { CurrentStaff, SESSION_COOKIE, staffOf } from '../access/staff-guard.js';
import { PanelController } from './panel-controller.js';
import { ValidPipe } from './valid-pipe.js';

const noteSchema = z.object({ text: z.string().min(1), to: z.object({ id: z.guid() }) });

@PanelController('example')
class ExampleController {
  constructor(private readonly database: Database) {}

  @Get()
  who(@CurrentStaff() staff: StaffSession): Promise<unknown> {
    return this.database.withRestaurant(staff.restaurantId, ({ restaurantId }) =>
      Promise.resolve({ restaurantId, staffUserId: staff.staffUserId }),
    );
  }

  @Get(':id')
  one(@Param('id', new ValidPipe(z.guid())) id: string): unknown {
    return { id };
  }

  @Post()
  write(@Body(new ValidPipe(noteSchema)) note: z.infer<typeof noteSchema>): unknown {
    return note;
  }
}

describe('PanelController', () => {
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  let app: PanelApp;
  let staff: StaffSession;

  beforeAll(async () => {
    app = await startPanelApp({ controllers: [ExampleController], clock });
    staff = app.access.add();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lets nobody in without a session, before looking at what they ask', async () => {
    for (const request of [
      app.request('example'),
      app.request('example/not-an-id'),
      app.request('example', { method: 'POST', body: {} }),
    ]) {
      expect((await request).status).toBe(401);
    }
  });

  it('works for whoever has one, in their restaurant, and nothing is cached', async () => {
    const other = app.access.add();

    const mine = await app.request('example', { as: staff });
    expect(mine).toMatchObject({
      status: 200,
      body: { restaurantId: staff.restaurantId, staffUserId: staff.staffUserId },
    });
    expect(mine.headers.get('cache-control')).toBe('no-store');
    expect((await app.request('example', { as: other })).body).toEqual({
      restaurantId: other.restaurantId,
      staffUserId: other.staffUserId,
    });
  });

  it('finds the cookie among others, and does not mistake one with a similar name', async () => {
    const token = app.access.open(staff.staffUserId);
    const ask = async (cookie: string) => (await app.request('example', { cookie })).status;

    expect(await ask(`theme=dark; ${SESSION_COOKIE}=${token}; other=1`)).toBe(200);
    expect(await ask(`x${SESSION_COOKIE}=${token}`)).toBe(401);
    expect(await ask(`${SESSION_COOKIE}=`)).toBe(401);
    expect(await ask(token)).toBe(401);
  });

  it('stops working when the session ends', async () => {
    const token = app.access.open(staff.staffUserId);
    clock.advance(PANEL_SESSION_MS);

    const { status } = await app.request('example', { cookie: `${SESSION_COOKIE}=${token}` });
    expect(status).toBe(401);
  });

  it('fails instead of guessing who asks where there is no guard', () => {
    expect(() => staffOf({} as Parameters<typeof staffOf>[0])).toThrow('sin StaffGuard');
  });

  it('refuses what does not meet the schema, and says which field without its value', async () => {
    const written = await app.request('example', {
      as: staff,
      method: 'POST',
      body: { text: '', to: { id: 'Calle 1 # 2-3' } },
    });

    expect(written).toMatchObject({
      status: 400,
      body: { code: 'invalid_request', fields: ['text', 'to.id'] },
    });
    expect(JSON.stringify(written.body)).not.toContain('Calle');
    expect((await app.request('example/7', { as: staff })).status).toBe(400);
  });

  it('gives the route only what the schema names', async () => {
    const id = randomUUID();
    const { body } = await app.request('example', {
      as: staff,
      method: 'POST',
      body: { text: 'Hola', to: { id }, restaurantId: randomUUID() },
    });

    expect(body).toEqual({ text: 'Hola', to: { id } });
  });
});
