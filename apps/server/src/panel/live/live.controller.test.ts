import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { type PanelApp, startPanelApp } from '../../../test/support/panel/panel-app.js';
import { recordingLogger } from '../../../test/support/recording-logger.js';
import type { StaffSession } from '../access/panel-access.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { FakeLiveAlerts } from './fake-live-alerts.js';
import { LiveAlerts } from './live-alerts.js';
import { LiveController } from './live.controller.js';
import { LIVE_TIMES } from './live-times.js';

const ALERT = { kind: 'order_changed', orderId: '6f0c2b1e-5a43-4a0e-9a51-0d6c5f1f7a10' } as const;

describe('route of the live alerts', () => {
  let live: FakeLiveAlerts;
  let app: PanelApp;
  let staff: StaffSession;
  let isClosed: boolean;

  const start = async (beatMs: number) => {
    live = new FakeLiveAlerts();
    app = await startPanelApp({
      controllers: [LiveController],
      providers: [
        { provide: LiveAlerts, useValue: live },
        { provide: LIVE_TIMES, useValue: { beatMs } },
        { provide: AppLogger, useValue: recordingLogger().logger },
      ],
    });
    staff = app.access.add();
    isClosed = false;
  };

  beforeEach(() => start(60_000));

  afterEach(async () => {
    if (!isClosed) {
      await app.close();
    }
  });

  /** Reads the stream as it comes, without the browser that would open it again. */
  const open = async (as: StaffSession = staff) => {
    const abort = new AbortController();
    const response = await fetch(`${app.url}/api/panel/live`, {
      headers: { cookie: app.cookieOf(as) },
      signal: abort.signal,
    });
    const stream = {
      response,
      text: '',
      isOver: false,
      leave: () => {
        abort.abort();
      },
    };
    void (async () => {
      const decoder = new TextDecoder();
      try {
        for await (const chunk of response.body ?? []) {
          stream.text += decoder.decode(chunk as Uint8Array, { stream: true });
        }
      } catch {
        // It was cut.
      }
      stream.isOver = true;
    })();
    return stream;
  };

  it('starts with a resync and then brings each alert, one event for each', async () => {
    const stream = await open();
    await until(() => stream.text !== '');
    live.send({ restaurantId: staff.restaurantId, alert: ALERT });

    await until(() => stream.text.includes('order_changed'));
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream');
    expect(stream.response.headers.get('cache-control')).toBe('no-store');
    expect(stream.text).toBe(
      `data: {"kind":"resync"}\n\ndata: ${JSON.stringify({ kind: 'alert', alert: ALERT })}\n\n`,
    );
  });

  it('only brings the ones of the restaurant of the session', async () => {
    const [mine, other] = [await open(), await open(app.access.add())];
    live.send({ restaurantId: staff.restaurantId, alert: ALERT });

    await until(() => mine.text.includes('order_changed'));
    expect(other.text).not.toContain('order_changed');
  });

  it('stops listening when the tablet leaves', async () => {
    const [first, second] = [await open(), await open()];
    expect(live.size).toBe(2);

    first.leave();
    await until(() => live.size === 1);
    second.leave();
    await until(() => live.size === 0);
  });

  it('gives a sign of life, so that nobody takes a quiet connection for a dead one', async () => {
    await app.close();
    await start(20);
    const stream = await open();

    await until(() => stream.text.split('event: beat\ndata: 0\n\n').length > 3);
  });

  it('ends when the session does', async () => {
    await app.close();
    await start(20);
    const [stream, still] = [await open(), await open(app.access.add())];
    await until(() => stream.text.includes('beat'));

    app.access.deactivate(staff.staffUserId);

    await until(() => stream.isOver);
    expect(live.size).toBe(1);
    expect(still.isOver).toBe(false);
  });

  it('survives an alert that arrives while the connection is ending', async () => {
    await app.close();
    await start(20);
    const stream = await open();

    app.access.sessionOf = () => {
      setImmediate(() => {
        live.send({ restaurantId: staff.restaurantId, alert: ALERT });
      });
      return Promise.resolve(null);
    };

    await until(() => stream.isOver);
    expect(stream.text).not.toContain('order_changed');
  });

  it('ends when nobody can say if the session is still good', async () => {
    await app.close();
    await start(20);
    const stream = await open();

    app.access.sessionOf = () => Promise.reject(new Error('Postgres no responde'));

    await until(() => stream.isOver);
    expect(live.size).toBe(0);
  });

  it('does not hold the shutdown of the process', async () => {
    const [stream, other] = [await open(), await open()];

    const startedAt = Date.now();
    await app.close();
    isClosed = true;

    expect(Date.now() - startedAt).toBeLessThan(2_000);
    await until(() => stream.isOver && other.isOver);
    expect(live.size).toBe(0);
  });
});

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('No ocurrió a tiempo');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
