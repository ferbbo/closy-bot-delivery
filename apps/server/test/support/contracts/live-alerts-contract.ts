import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { LiveEvent } from '../../../src/panel/api/live.js';
import type { LiveAlerts } from '../../../src/panel/live/live-alerts.js';
import type { PanelAlert } from '../../../src/platform/alerts/panel-alert.js';
import type { ContractHarness } from './harness.js';

export interface LiveAlertsHarness extends Omit<ContractHarness, 'inRestaurant'> {
  live: LiveAlerts;
  /** As `PanelAlerts.publish` in a transaction that commits. */
  publish: (restaurantId: string, alert: PanelAlert) => Promise<void>;
  /** Cuts the connection that brings the alerts. Coming back is up to the implementation. */
  interrupt: () => Promise<void>;
}

const newAlert = (): PanelAlert => ({ kind: 'order_changed', orderId: randomUUID() });

/** What every implementation of `LiveAlerts` must meet. */
export function describeLiveAlertsContract(
  name: string,
  create: () => Promise<LiveAlertsHarness>,
): void {
  describe(`contract of the live alerts: ${name}`, () => {
    let harness: LiveAlertsHarness;
    let restaurantId: string;
    let stops: (() => void)[] = [];

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
    });

    afterEach(() => {
      for (const stop of stops) {
        stop();
      }
      stops = [];
    });

    /** Listens and waits for its first event. */
    const listen = async (inRestaurant = restaurantId) => {
      const events: LiveEvent[] = [];
      const stop = harness.live.listen(inRestaurant, (event) => events.push(event));
      stops.push(stop);
      await until(() => events.length > 0);
      return { events, stop };
    };

    it('starts with a resync, and then brings each alert in order', async () => {
      const { events } = await listen();
      const [first, second] = [newAlert(), newAlert()];
      await harness.publish(restaurantId, first);
      await harness.publish(restaurantId, second);

      await until(() => events.length >= 3);
      expect(events).toEqual([
        { kind: 'resync' },
        { kind: 'alert', alert: first },
        { kind: 'alert', alert: second },
      ]);
    });

    it('brings them to everyone in the restaurant, and to nobody else', async () => {
      const other = await listen(await harness.createRestaurant());
      const [one, another] = [await listen(), await listen()];
      const alert = newAlert();
      await harness.publish(restaurantId, alert);

      await until(() => one.events.length >= 2 && another.events.length >= 2);
      expect(one.events.at(-1)).toEqual({ kind: 'alert', alert });
      expect(another.events.at(-1)).toEqual({ kind: 'alert', alert });
      expect(other.events).toEqual([{ kind: 'resync' }]);
    });

    it('stops when it is told to, without stopping the others', async () => {
      const [stopped, still] = [await listen(), await listen()];
      stopped.stop();
      stopped.stop();
      await harness.publish(restaurantId, newAlert());

      await until(() => still.events.length >= 2);
      expect(stopped.events).toEqual([{ kind: 'resync' }]);
    });

    it('keeps going when a listener fails', async () => {
      const fails = () => {
        throw new Error('La pestaña se cerró');
      };
      stops.push(harness.live.listen(restaurantId, fails));
      const { events } = await listen();
      await harness.publish(restaurantId, newAlert());

      await until(() => events.length >= 2);
    });

    it('T-30: asks to read everything again after losing the connection', async () => {
      const { events } = await listen();
      await harness.interrupt();

      await until(() => events.filter(({ kind }) => kind === 'resync').length >= 2);
      const alert = newAlert();
      await harness.publish(restaurantId, alert);
      await until(() => events.some((event) => event.kind === 'alert'));
      expect(events.at(-1)).toEqual({ kind: 'alert', alert });
    });
  });
}

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('El evento no llegó a tiempo');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
