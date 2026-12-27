import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import {
  PANEL_ALERTS_CHANNEL,
  type PanelAlert,
  panelAlertSignalSchema,
} from '../../../src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../src/platform/alerts/postgres-panel-alerts.js';
import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

describe('panel alerts through Postgres', () => {
  const alerts = new PostgresPanelAlerts();
  const received: unknown[] = [];
  let db: TestDatabase;
  let restaurantId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    ({ restaurantId } = await createRestaurant(db.owner));
    db.app.on('notification', ({ payload }) => received.push(JSON.parse(payload ?? 'null')));
    await db.app.query(`LISTEN ${PANEL_ALERTS_CHANNEL}`);
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(() => {
    received.length = 0;
  });

  /** Postgres delivers what is waiting before it answers a query of the listening connection. */
  const arrived = async () => {
    await db.app.query('SELECT 1');
    return received;
  };

  it('arrives once the transaction commits, with the restaurant of the context', async () => {
    const alert: PanelAlert = { kind: 'kitchen_ticket_published', orderId: randomUUID() };

    await db.database.withRestaurant(restaurantId, async (context) => {
      await alerts.publish(context, alert);
      expect(await arrived()).toEqual([]);
    });

    expect(await arrived()).toEqual([{ restaurantId, alert }]);
    expect(panelAlertSignalSchema.parse(received[0])).toEqual({ restaurantId, alert });
  });

  it('never arrives if the transaction is undone', async () => {
    const undone = db.database.withRestaurant(restaurantId, async (context) => {
      await alerts.publish(context, { kind: 'kitchen_ticket_updated', orderId: randomUUID() });
      throw new Error('Se deshace');
    });

    await expect(undone).rejects.toThrow('Se deshace');
    expect(await arrived()).toEqual([]);
  });
});
