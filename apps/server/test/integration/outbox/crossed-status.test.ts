import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { OutboxQueue } from '../../../src/modules/outbox/outbox-queue.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { SystemClock } from '../../../src/platform/clock/clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { AccessTokenVault } from '../../../src/platform/whatsapp/access-token-vault.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import {
  createChat,
  createSendingRestaurant,
  enqueueText,
  storedMessage,
} from './outbox-fixtures.js';

type Query = (args: unknown) => Promise<unknown>;

/** The same transaction, with something that happens right after its nth query to the outbox. */
function afterQuery(
  { restaurantId, tx }: RestaurantContext,
  nth: number,
  work: () => Promise<unknown>,
): RestaurantContext {
  let queries = 0;
  const outboxMessage = new Proxy(tx.outboxMessage, {
    get: (target, name) => async (args: unknown) => {
      const result = await (Reflect.get(target, name) as Query)(args);
      queries += 1;
      if (queries === nth) {
        await work();
      }
      return result;
    },
  });
  return {
    restaurantId,
    tx: new Proxy(tx, {
      get: (target, name): unknown =>
        name === 'outboxMessage' ? outboxMessage : Reflect.get(target, name),
    }),
  };
}

describe('a delivery failure that crosses with the mark of the sender', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  it.each([1, 2, 3])('is not lost if the mark lands after its query %i', async (nth) => {
    const alerts = new FakePanelAlerts();
    const clock = new SystemClock();
    const outbox = new PostgresOutbox(alerts, clock);
    const queue = new OutboxQueue(db.database, alerts, clock);
    const { restaurantId } = await createSendingRestaurant(db, new AccessTokenVault('key'));
    const id = await enqueueText(db, outbox, await createChat(db, restaurantId), 'Hola');
    const claimed = await queue.claim();
    if (!claimed) {
      throw new Error('No había nada que tomar');
    }
    const whatsappMessageId = `wamid.CROSSED_${nth.toString()}`;
    let marked = false;
    const mark = async () => {
      if (!marked) {
        marked = await queue.markSent(claimed, whatsappMessageId);
      }
    };
    const record = () =>
      db.database.withRestaurant(restaurantId, (context) =>
        outbox.recordDeliveryStatus(afterQuery(context, nth, mark), {
          whatsappMessageId,
          status: 'failed',
          errorCode: '131026',
        }),
      );

    const refused = await record().then(
      () => false,
      () => true,
    );
    await mark();
    if (refused) {
      // Meta only repeats what was refused.
      await record();
    }

    expect((await storedMessage(db, id)).status).toBe('failed');
    expect(alerts.published).toHaveLength(1);
  });
});
