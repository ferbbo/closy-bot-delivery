import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { Conversations } from '../../../src/modules/escalation/conversations.js';
import { EscalationModule } from '../../../src/modules/escalation/escalation.module.js';
import { PostgresConversations } from '../../../src/modules/escalation/postgres-conversations.js';
import { PostgresEscalation } from '../../../src/modules/escalation/postgres-escalation.js';
import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { FakeBucket } from '../../../src/platform/storage/fake-bucket.js';
import { describeConversationsContract } from '../../support/contracts/conversations-contract.js';
import { recordingLogger } from '../../support/recording-logger.js';
import {
  createConversation,
  createRestaurant,
  createStaffUser,
  PHONE,
} from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import { storeMessage } from './thread-fixtures.js';

describeConversationsContract('PostgresConversations', async () => {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  const clock = new FakeClock('2026-12-28T00:30:00Z');
  const { logger } = recordingLogger();
  return {
    conversations: new PostgresConversations(logger, new FakeBucket()),
    escalation: new PostgresEscalation(new FakeOutbox(alerts), alerts, clock, logger),
    clock,
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    createStaffUser: (restaurantId) => createStaffUser(db.owner, restaurantId),
    createConversation: (restaurantId, { name, phone }) =>
      db.database.withRestaurant(restaurantId, async (context) => {
        const { conversationId, customerId } = await createConversation(context, phone);
        await context.tx.customer.update({
          where: { id: customerId, restaurantId },
          data: { name },
        });
        return conversationId;
      }),
    closeConversation: async (_restaurantId, conversationId) => {
      await db.owner.query('UPDATE conversations SET closed_at = now() WHERE id = $1', [
        conversationId,
      ]);
    },
    writeMessage: (restaurantId, conversationId, message) =>
      db.database.withRestaurant(restaurantId, (context) =>
        storeMessage(context, conversationId, message, clock.now()),
      ),
    close: () => db.drop(),
  };
});

describe('PostgresConversations', () => {
  const now = new Date('2026-12-28T00:30:00Z');
  const { logger, records } = recordingLogger();
  const conversations = new PostgresConversations(logger, new FakeBucket());
  let db: TestDatabase;
  let restaurantId: string;
  let conversationId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    records.length = 0;
    ({ restaurantId } = await createRestaurant(db.owner));
    ({ conversationId } = await inRestaurant((context) => createConversation(context, PHONE)));
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  it('is what the processes receive when they ask for the conversations', async () => {
    const provided = new Map<unknown, unknown>([
      [Clock, new FakeClock(now)],
      [PanelAlerts, new FakePanelAlerts()],
      [AppLogger, logger],
    ]);
    const module = await Test.createTestingModule({ imports: [EscalationModule] })
      .useMocker((token) => provided.get(token))
      .compile();

    expect(module.get(Conversations)).toBeInstanceOf(PostgresConversations);
  });

  it('one with a reason it does not know does not hide the others', async () => {
    await db.owner.query(
      `UPDATE conversations SET mode = 'human', escalation_reason = 'texto raro' WHERE id = $1`,
      [conversationId],
    );

    expect(await inRestaurant((context) => conversations.listForPanel(context))).toMatchObject([
      { id: conversationId, attention: { mode: 'human', reason: null, staffUserId: null } },
    ]);
    expect(records).toMatchObject([
      { level: 'error', message: 'Una conversación tiene un motivo de escalamiento desconocido' },
    ]);
  });

  it('D-97 gives a link that lasts five minutes', async () => {
    const messageId = await inRestaurant((context) =>
      storeMessage(context, conversationId, { author: 'customer', kind: 'audio', hasFile: true }),
    );

    expect(await inRestaurant((context) => conversations.fileUrl(context, messageId))).toMatch(
      /\?expires=300$/,
    );
  });

  it('gives no link to a file in the folder of another restaurant, and says so', async () => {
    const messageId = await inRestaurant((context) =>
      storeMessage(context, conversationId, { author: 'customer', kind: 'image', hasFile: true }),
    );
    await db.owner.query('UPDATE messages SET media_key = $2 WHERE id = $1', [
      messageId,
      `restaurantes/${randomUUID()}/foto.jpg`,
    ]);

    expect(await inRestaurant((context) => conversations.fileUrl(context, messageId))).toBeNull();
    expect(records).toMatchObject([
      { level: 'error', message: 'El archivo de un mensaje no es de su restaurante' },
    ]);
  });

  it('fails when there is a file and no bucket, instead of hiding it (D-96)', async () => {
    const messageId = await inRestaurant((context) =>
      storeMessage(context, conversationId, { author: 'customer', kind: 'image', hasFile: true }),
    );

    await expect(
      inRestaurant((context) => new PostgresConversations(logger).fileUrl(context, messageId)),
    ).rejects.toThrow('Ningún proceso tiene todavía un bucket conectado');
  });
});
