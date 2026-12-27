import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { OutboxQueue } from '../../../src/modules/outbox/outbox-queue.js';
import { OutboxSender } from '../../../src/modules/outbox/outbox-sender.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { ExternalFailure } from '../../../src/platform/external/external-result.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../../src/platform/logging/log-writer.js';
import { AccessTokenVault } from '../../../src/platform/whatsapp/access-token-vault.js';
import { FakeWhatsAppClient } from '../../../src/platform/whatsapp/fake-whatsapp-client.js';
import type { TextMessage } from '../../../src/platform/whatsapp/whatsapp-client.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import {
  createChat,
  createSendingRestaurant,
  enqueueText,
  storedMessage,
} from './outbox-fixtures.js';

const TEMPORARY: ExternalFailure[] = [
  { reason: 'timeout' },
  { reason: 'rate_limited' },
  { reason: 'unavailable' },
  { reason: 'invalid_response' },
  { reason: 'timeout' },
];

describe('OutboxSender', () => {
  const start = new Date('2026-12-28T00:30:00Z');
  const vault = new AccessTokenVault('encryption-key');
  let db: TestDatabase;
  let clock: FakeClock;
  let alerts: FakePanelAlerts;
  let whatsapp: FakeWhatsAppClient;
  let outbox: PostgresOutbox;
  let queue: OutboxQueue;
  let sender: OutboxSender;
  let logs: string[];
  let restaurant: Awaited<ReturnType<typeof createSendingRestaurant>>;
  let chat: Awaited<ReturnType<typeof createChat>>;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
    clock = new FakeClock(start);
    alerts = new FakePanelAlerts();
    whatsapp = new FakeWhatsAppClient();
    logs = [];
    outbox = new PostgresOutbox(alerts, clock);
    queue = new OutboxQueue(db.database, alerts, clock);
    sender = senderWith(whatsapp);
    restaurant = await createSendingRestaurant(db, vault);
    chat = await createChat(db, restaurant.restaurantId);
  });

  const senderWith = (client: FakeWhatsAppClient) =>
    new OutboxSender(
      queue,
      client,
      vault,
      new AppLogger(
        new LogWriter({
          clock,
          level: 'debug',
          json: true,
          secrets: [],
          write: (line) => logs.push(line),
        }),
      ),
    );

  const enqueue = (text: string, to = chat) => enqueueText(db, outbox, to, text);

  /** Sends one after another everything that may go out now. */
  const sendAll = async (by = sender) => {
    for (let claimed = await queue.claim(); claimed; claimed = await queue.claim()) {
      await by.deliver(claimed);
    }
  };

  const sentTexts = () => whatsapp.sends.requests.map(({ text }) => text);

  const claim = async () => {
    const claimed = await queue.claim();
    if (!claimed) {
      throw new Error('No había nada que tomar');
    }
    return claimed;
  };

  const failureAlert = (outboxMessageId: string) => ({
    restaurantId: restaurant.restaurantId,
    alert: { kind: 'outbox_message_failed', outboxMessageId, conversationId: chat.conversationId },
  });

  it('sends each message from the number of its restaurant and keeps the id of Meta', async () => {
    const other = await createSendingRestaurant(db, vault);
    const theirChat = await createChat(db, other.restaurantId);
    const mine = await enqueue('Hola');
    const theirs = await enqueue('Buenas', theirChat);
    whatsapp.sends.answerNext({ messageId: 'wamid.ONE' }, { messageId: 'wamid.TWO' });

    await sendAll();

    const request = { timeoutMs: 10_000 };
    expect(whatsapp.sends.requests).toEqual([
      {
        ...request,
        phoneNumberId: restaurant.phoneNumberId,
        accessToken: restaurant.accessToken,
        to: chat.phone,
        text: 'Hola',
      },
      {
        ...request,
        phoneNumberId: other.phoneNumberId,
        accessToken: other.accessToken,
        to: theirChat.phone,
        text: 'Buenas',
      },
    ]);
    const sent = { status: 'sent', attempts: 1, lastError: null };
    expect(await storedMessage(db, mine)).toMatchObject({
      ...sent,
      whatsappMessageId: 'wamid.ONE',
    });
    expect(await storedMessage(db, theirs)).toMatchObject({
      ...sent,
      whatsappMessageId: 'wamid.TWO',
    });
    expect(alerts.published).toEqual([]);
  });

  it('T-27 keeps the order of a conversation while one is retried, and others go on', async () => {
    const other = await createChat(db, restaurant.restaurantId);
    await enqueue('Uno');
    await enqueue('Dos');
    await enqueue('Otro cliente', other);
    whatsapp.sends.failNext({ reason: 'unavailable' });

    await sendAll();
    expect(sentTexts()).toEqual(['Uno', 'Otro cliente']);

    clock.advance(2_000);
    await sendAll();
    expect(sentTexts()).toEqual(['Uno', 'Otro cliente', 'Uno', 'Dos']);
  });

  it('T-27 several senders at once send each message once and in order', async () => {
    const chats = [
      chat,
      ...(await Promise.all([1, 2, 3].map(() => createChat(db, restaurant.restaurantId)))),
    ];
    for (let index = 0; index < 5; index += 1) {
      await Promise.all(chats.map((to) => enqueue(index.toString(), to)));
    }

    const until = Date.now() + 10_000;
    while (whatsapp.sends.requests.length < 20 && Date.now() < until) {
      await Promise.all([1, 2, 3, 4, 5, 6].map(() => sendAll()));
    }

    for (const { phone } of chats) {
      expect(
        whatsapp.sends.requests.filter(({ to }) => to === phone).map(({ text }) => text),
      ).toEqual(['0', '1', '2', '3', '4']);
    }
  });

  it('T-28 retries after 2 s, 10 s, 1 min and 5 min, and then fails and alerts', async () => {
    const id = await enqueue('Uno');
    whatsapp.sends.failNext(...TEMPORARY);

    await sendAll();
    for (const [index, delay] of [2_000, 10_000, 60_000, 300_000].entries()) {
      expect(await storedMessage(db, id)).toMatchObject({
        status: 'pending',
        attempts: index + 1,
        lastError: TEMPORARY[index]?.reason,
      });
      clock.advance(delay - 1);
      await sendAll();
      expect(whatsapp.sends.requests).toHaveLength(index + 1);
      expect(alerts.published).toEqual([]);
      clock.advance(1);
      await sendAll();
      expect(whatsapp.sends.requests).toHaveLength(index + 2);
    }

    expect(await storedMessage(db, id)).toMatchObject({
      status: 'failed',
      attempts: 5,
      lastError: 'timeout',
    });
    expect(alerts.published).toEqual([failureAlert(id)]);
    clock.advance(3_600_000);
    await sendAll();
    expect(whatsapp.sends.requests).toHaveLength(5);
  });

  it('T-28 counts the wait from the answer of Meta, not from the call', async () => {
    await enqueue('Uno');
    class SlowClient extends FakeWhatsAppClient {
      override sendText(message: TextMessage) {
        clock.advance(9_000);
        return super.sendText(message);
      }
    }
    const slow = new SlowClient();
    slow.sends.failNext({ reason: 'timeout' });
    await sendAll(senderWith(slow));

    clock.advance(1_999);
    expect(await queue.claim()).toBeUndefined();
    clock.advance(1);
    expect(await queue.claim()).toBeDefined();
  });

  it('T-28 does not retry a definitive error, alerts, and goes on with the next message', async () => {
    const id = await enqueue('Uno');
    await enqueue('Dos');
    whatsapp.sends.failNext({ reason: 'rejected', code: '131047' });

    await sendAll();

    expect(await storedMessage(db, id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: '131047',
      whatsappMessageId: null,
    });
    expect(alerts.published).toEqual([failureAlert(id)]);
    expect(sentTexts()).toEqual(['Uno', 'Dos']);
  });

  it.each<[string, () => string | null]>([
    ['there is no token', () => null],
    ['the token is of another restaurant', () => vault.seal(randomUUID(), 'token')],
  ])('fails and alerts without calling Meta when %s', async (_name, sealed) => {
    await db.owner.query('UPDATE restaurants SET whatsapp_token_encrypted = $1', [sealed()]);
    const id = await enqueue('Uno');

    await sendAll();

    expect(whatsapp.sends.requests).toEqual([]);
    expect(await storedMessage(db, id)).toMatchObject({
      status: 'failed',
      lastError: 'missing_access_token',
    });
    expect(alerts.published).toEqual([failureAlert(id)]);
  });

  it('calls Meta with no transaction open and the row free', async () => {
    const id = await enqueue('Uno');
    const seen: unknown[] = [];
    class WatchingClient extends FakeWhatsAppClient {
      override async sendText(message: TextMessage) {
        const { rows } = await db.owner.query<{ open: number }>(
          `SELECT count(*)::int AS open FROM pg_stat_activity
           WHERE datname = current_database() AND pid <> pg_backend_pid() AND xact_start IS NOT NULL`,
        );
        const free = await db.owner.query(
          'SELECT 1 FROM outbox_messages WHERE id = $1 FOR UPDATE NOWAIT',
          [id],
        );
        seen.push({ open: rows[0]?.open, free: free.rowCount });
        return super.sendText(message);
      }
    }

    await sendAll(senderWith(new WatchingClient()));

    expect(seen).toEqual([{ open: 0, free: 1 }]);
    expect((await storedMessage(db, id)).status).toBe('sent');
  });

  describe('when a sender dies or is late', () => {
    it('another one takes the message after 30 seconds, not before', async () => {
      const id = await enqueue('Uno');
      await claim();

      clock.advance(29_999);
      await sendAll();
      expect(sentTexts()).toEqual([]);

      clock.advance(1);
      await sendAll();
      expect(sentTexts()).toEqual(['Uno']);
      expect(await storedMessage(db, id)).toMatchObject({ status: 'sent', attempts: 2 });
    });

    it('a message whose five attempts never ended fails and alerts', async () => {
      const id = await enqueue('Uno');
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await claim();
        clock.advance(30_000);
      }

      await sendAll();

      expect(sentTexts()).toEqual([]);
      expect(await storedMessage(db, id)).toMatchObject({
        status: 'failed',
        lastError: 'interrupted',
      });
      expect(alerts.published).toEqual([failureAlert(id)]);
    });

    it('a late success counts, and avoids more attempts', async () => {
      const id = await enqueue('Uno');
      const late = await claim();
      clock.advance(30_000);
      const second = await claim();
      whatsapp.sends.answerNext({ messageId: 'wamid.LATE' });
      whatsapp.sends.failNext({ reason: 'rejected', code: '131047' });

      await sender.deliver(late);
      await sender.deliver(second);

      expect(await storedMessage(db, id)).toMatchObject({
        status: 'sent',
        whatsappMessageId: 'wamid.LATE',
        lastError: null,
      });
      expect(alerts.published).toEqual([]);
    });

    it('a late failure does not touch the attempt of another', async () => {
      const id = await enqueue('Uno');
      const late = await claim();
      clock.advance(30_000);
      const second = await claim();
      const before = await storedMessage(db, id);
      whatsapp.sends.failNext({ reason: 'timeout' }, { reason: 'rejected', code: '131047' });

      await sender.deliver(late);
      await sender.deliver(late);
      expect(await storedMessage(db, id)).toEqual(before);
      expect(alerts.published).toEqual([]);

      await sender.deliver(second);
      expect((await storedMessage(db, id)).status).toBe('sent');
    });
  });

  it('insists on writing that Meta accepted the message, instead of sending it twice', async () => {
    const id = await enqueue('Uno');
    const claimed = await claim();
    const markSent = queue.markSent.bind(queue);
    let failures = 1;
    queue.markSent = (...args) =>
      failures-- > 0 ? Promise.reject(new Error('Postgres no responde')) : markSent(...args);

    await sender.deliver(claimed);

    expect((await storedMessage(db, id)).status).toBe('sent');
    expect(sentTexts()).toEqual(['Uno']);
  });

  describe('a delivery status that arrives before the message is marked as sent', () => {
    const record = (whatsappMessageId: string) =>
      db.database.withRestaurant(restaurant.restaurantId, (context) =>
        outbox.recordDeliveryStatus(context, {
          whatsappMessageId,
          status: 'failed',
          errorCode: '131047',
        }),
      );

    it('is refused, so that Meta repeats it and the failure is not lost', async () => {
      const id = await enqueue('Uno');
      const claimed = await claim();
      whatsapp.sends.answerNext({ messageId: 'wamid.EARLY' });

      await expect(record('wamid.EARLY')).rejects.toThrow('Meta lo repetirá');
      await sender.deliver(claimed);

      expect(await record('wamid.EARLY')).toBe('recorded');
      expect((await storedMessage(db, id)).status).toBe('failed');
      expect(alerts.published).toEqual([failureAlert(id)]);
    });

    it('is of nobody if no message is on its way', async () => {
      await enqueue('Uno');
      expect(await record('wamid.OTHER')).toBe('unknown_message');

      whatsapp.sends.failNext({ reason: 'timeout' });
      await sendAll();
      expect(await record('wamid.OTHER')).toBe('unknown_message');

      clock.advance(2_000);
      await claim();
      clock.advance(30_000);
      expect(await record('wamid.OTHER')).toBe('unknown_message');
    });

    it('is recorded at once if it is of another message', async () => {
      await enqueue('Uno');
      whatsapp.sends.answerNext({ messageId: 'wamid.ONE' });
      await sendAll();
      await enqueue('Dos');
      await claim();

      expect(await record('wamid.ONE')).toBe('recorded');
    });
  });

  it('T-32 its logs carry neither the text nor the phone nor the token', async () => {
    await enqueue('Una hamburguesa sin cebolla');
    whatsapp.sends.failNext({ reason: 'timeout' }, { reason: 'rejected', code: '131047' });
    await sendAll();
    clock.advance(2_000);
    await sendAll();
    await enqueue('Una hamburguesa sin cebolla');
    await sendAll();

    const all = logs.join('\n');
    expect(logs).toHaveLength(3);
    expect(all).toContain('"reason":"131047"');
    for (const hidden of ['hamburguesa', chat.phone, restaurant.accessToken, 'wamid']) {
      expect(all).not.toContain(hidden);
    }
  });
});
