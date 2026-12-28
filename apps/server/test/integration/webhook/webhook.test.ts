import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { Outbox } from '../../../src/modules/outbox/outbox.js';
import { WebhookModule } from '../../../src/modules/webhook/webhook.module.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { AppConfig } from '../../../src/platform/config/app-config.js';
import { Database } from '../../../src/platform/database/database.js';
import { DatabaseModule } from '../../../src/platform/database/database.module.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../../src/platform/logging/log-writer.js';
import { PlatformModule } from '../../../src/platform/platform.module.js';
import { configureHttp, HTTP_OPTIONS } from '../../../src/platform/process/http-app.js';
import {
  deliveryStatus,
  inboundMessage,
  signWebhook,
  type Webhook,
} from '../../support/meta/webhooks.js';
import { createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const APP_SECRET = 'app-secret-value';
const VERIFY_TOKEN = 'verify-token-value';
const START = new Date('2026-12-31T22:00:00.000Z');

const CONFIG: AppConfig = {
  NODE_ENV: 'test',
  PORT: 3000,
  LOG_LEVEL: 'debug',
  WHATSAPP_APP_SECRET: APP_SECRET,
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN,
};

const after = (seconds: number) => new Date(START.getTime() + seconds * 1_000);

interface ConversationRow {
  id: string;
  last_customer_message_at: Date;
  turn_pending_since: Date | null;
  turn_ready_at: Date | null;
  closed_at: Date | null;
}

describe('webhook of WhatsApp', () => {
  const clock = new FakeClock(START);
  const outbox = new FakeOutbox();
  const alerts = new FakePanelAlerts();
  let logs: unknown[] = [];
  let db: TestDatabase;
  let app: NestExpressApplication;
  let url: string;
  let phoneCount = 0;
  let phone: string;
  let restaurantId: string;
  let phoneNumberId: string;

  async function startApp(config: AppConfig, databaseUrl: string | undefined) {
    const writer = new LogWriter({
      clock,
      level: 'debug',
      json: true,
      secrets: [],
      write: (line) => logs.push(JSON.parse(line) as unknown),
    });
    const module = await Test.createTestingModule({
      imports: [
        PlatformModule.with({ config, clock, logger: new AppLogger(writer) }),
        DatabaseModule.forUrl(databaseUrl),
        WebhookModule,
      ],
    })
      .overrideProvider(Outbox)
      .useValue(outbox)
      .overrideProvider(PanelAlerts)
      .useValue(alerts)
      .compile();
    const started = module.createNestApplication<NestExpressApplication>({
      ...HTTP_OPTIONS,
      logger: false,
    });
    configureHttp(started);
    await started.listen(0, '127.0.0.1');
    return { started, address: `${await started.getUrl()}/webhooks/whatsapp` };
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    ({ started: app, address: url } = await startApp(CONFIG, db.appUrl));
  });

  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(START);
    logs = [];
    alerts.published.length = 0;
    phoneCount += 1;
    phone = `5730000${phoneCount.toString().padStart(5, '0')}`;
    ({ restaurantId, phoneNumberId } = await createRestaurant(db.owner));
  });

  const post = (
    webhook: Webhook,
    { signature, to = url }: { signature?: string; to?: string } = {},
  ) => {
    const body = JSON.stringify(webhook);
    return fetch(to, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signature ?? signWebhook(body, APP_SECRET),
      },
      body,
    });
  };

  const textMessage = (body: string, options: { at?: Date; id?: string; to?: string } = {}) =>
    inboundMessage({
      from: phone,
      at: options.at ?? clock.now(),
      phoneNumberId: options.to ?? phoneNumberId,
      content: { type: 'text', text: { body } },
      ...(options.id !== undefined && { id: options.id }),
    });

  const rows = async <T extends object>(
    table: string,
    inRestaurant = restaurantId,
  ): Promise<T[]> => {
    const order = table === 'messages' ? 'sequence' : 'created_at';
    const result = await db.owner.query<T>(
      `SELECT * FROM ${table} WHERE restaurant_id = $1 ORDER BY ${order}`,
      [inRestaurant],
    );
    return result.rows;
  };

  const onlyConversation = async () => {
    const [conversation, ...others] = await rows<ConversationRow>('conversations');
    if (!conversation || others.length > 0) {
      throw new Error('Se esperaba una sola conversación');
    }
    return conversation;
  };

  const change = (assignments: string) =>
    db.owner.query(`UPDATE conversations SET ${assignments} WHERE restaurant_id = $1`, [
      restaurantId,
    ]);

  /** Postgres refuses to store messages while the work runs. */
  const refuseMessages = async (statement: string, work: () => Promise<void>) => {
    await db.owner.query(`
      CREATE FUNCTION refuse_message() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN ${statement}; RETURN NEW; END $$;
      CREATE TRIGGER refuse_message BEFORE INSERT ON messages
        FOR EACH ROW EXECUTE FUNCTION refuse_message()`);
    try {
      await work();
    } finally {
      await db.owner.query('DROP FUNCTION refuse_message CASCADE');
    }
  };

  describe('verification', () => {
    const verify = (query: Record<string, string>) =>
      fetch(`${url}?${new URLSearchParams(query).toString()}`);

    it('answers the challenge of Meta as plain text', async () => {
      const response = await verify({
        'hub.mode': 'subscribe',
        'hub.verify_token': VERIFY_TOKEN,
        'hub.challenge': '1158201444',
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/plain');
      expect(await response.text()).toBe('1158201444');
    });

    it.each([
      ['another token', { 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '1' }],
      ['no token', { 'hub.mode': 'subscribe', 'hub.challenge': '1' }],
      [
        'another mode',
        { 'hub.mode': 'unsubscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1' },
      ],
      ['no challenge', { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN }],
    ])('refuses %s', async (_case, query: Record<string, string>) => {
      expect((await verify(query)).status).toBe(403);
    });
  });

  describe('signature', () => {
    it.each([
      ['of another secret', (body: string) => signWebhook(body, 'another-secret')],
      ['of another body', () => signWebhook('{}', APP_SECRET)],
      ['empty', () => ''],
    ])('T-02: a signature %s is refused and nothing is stored', async (_case, sign) => {
      const webhook = textMessage('Hola');

      expect((await post(webhook, { signature: sign(JSON.stringify(webhook)) })).status).toBe(401);
      expect(await rows('customers')).toEqual([]);
      expect(await rows('conversations')).toEqual([]);
      expect(await rows('messages')).toEqual([]);
    });

    it('refuses everything while the secrets are not configured', async () => {
      const { started, address } = await startApp(
        { NODE_ENV: 'test', PORT: 3000, LOG_LEVEL: 'debug' },
        undefined,
      );
      try {
        const query = 'hub.mode=subscribe&hub.verify_token=&hub.challenge=1';
        const webhook = textMessage('Hola');
        const signature = signWebhook(JSON.stringify(webhook), '');

        expect((await fetch(`${address}?${query}`)).status).toBe(403);
        expect((await post(webhook, { signature, to: address })).status).toBe(401);
      } finally {
        await started.close();
      }
    });
  });

  describe('messages', () => {
    it('stores the message, registers the customer and leaves a turn pending', async () => {
      const response = await post(textMessage('Dos hamburguesas', { id: 'wamid.FIRST' }));

      expect(response.status).toBe(200);
      expect(await rows('customers')).toMatchObject([{ phone, name: 'Cliente de prueba' }]);
      const conversation = await onlyConversation();
      expect(conversation).toMatchObject({
        mode: 'bot',
        last_customer_message_at: START,
        turn_pending_since: START,
        turn_ready_at: after(3),
      });
      expect(await rows('messages')).toMatchObject([
        {
          conversation_id: conversation.id,
          whatsapp_message_id: 'wamid.FIRST',
          author: 'customer',
          kind: 'text',
          text: 'Dos hamburguesas',
          turn_id: null,
          created_at: START,
        },
      ]);
    });

    it('keeps the file of a voice note', async () => {
      const content = { type: 'audio', audio: { id: 'media-1' } };
      await post(inboundMessage({ from: phone, at: START, phoneNumberId, content }));

      expect(await rows('messages')).toMatchObject([
        { kind: 'audio', text: null, whatsapp_media_id: 'media-1' },
      ]);
    });

    it('T-01: the same webhook delivered again, also in parallel, leaves one message', async () => {
      const webhook = textMessage('Hola');

      const statuses = await Promise.all(
        Array.from({ length: 5 }, async () => (await post(webhook)).status),
      );
      clock.advance(5_000);
      statuses.push((await post(webhook)).status);

      expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
      expect(await rows('messages')).toHaveLength(1);
      expect(await rows('customers')).toHaveLength(1);
      // The turn is not delayed either.
      expect((await onlyConversation()).turn_ready_at).toEqual(after(3));
    });

    it('T-01: a repeated message does not leave another turn after it was answered', async () => {
      const webhook = textMessage('Hola');
      await post(webhook);
      await change('turn_pending_since = NULL, turn_ready_at = NULL');

      expect((await post(webhook)).status).toBe(200);
      expect((await onlyConversation()).turn_pending_since).toBeNull();
    });

    it('T-01: a repeated message does not open another conversation after it was closed', async () => {
      const webhook = textMessage('Hola');
      await post(webhook);
      await change('closed_at = now(), turn_pending_since = NULL, turn_ready_at = NULL');

      expect((await post(webhook)).status).toBe(200);
      await onlyConversation();
    });

    it('stores every message of a new customer that writes in parallel, in one conversation', async () => {
      const texts = ['uno', 'dos', 'tres', 'cuatro'];
      const responses = await Promise.all(texts.map((body) => post(textMessage(body))));

      expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect(await rows('messages')).toHaveLength(4);
      await onlyConversation();
    });

    it('waits 3 seconds after the last message, and never more than 10 after the first', async () => {
      const readyAfterMessageAt = async (seconds: number) => {
        clock.set(after(seconds));
        await post(textMessage('Otra cosa'));
        const { turn_pending_since, turn_ready_at } = await onlyConversation();
        expect(turn_pending_since).toEqual(START);
        return turn_ready_at;
      };

      expect(await readyAfterMessageAt(0)).toEqual(after(3));
      expect(await readyAfterMessageAt(2)).toEqual(after(5));
      expect(await readyAfterMessageAt(8)).toEqual(after(10));
      expect(await readyAfterMessageAt(9)).toEqual(after(10));
    });

    it('does not bring forward a turn that waits for its retry', async () => {
      await post(textMessage('Hola'));
      await change(`turn_attempts = 1, turn_ready_at = '${after(60).toISOString()}'`);
      clock.set(after(20));

      await post(textMessage('¿Siguen ahí?'));

      expect((await onlyConversation()).turn_ready_at).toEqual(after(60));
    });

    it('leaves no turn for the bot while a person attends the conversation', async () => {
      await post(textMessage('Hola'));
      await change(`mode = 'human', turn_pending_since = NULL, turn_ready_at = NULL`);
      clock.advance(1_000);

      await post(textMessage('Quiero hablar con alguien'));

      expect(await rows('messages')).toHaveLength(2);
      expect(await onlyConversation()).toMatchObject({
        last_customer_message_at: after(1),
        turn_pending_since: null,
        turn_ready_at: null,
      });
    });

    it('opens another conversation when the previous one is closed', async () => {
      await post(textMessage('Hola'));
      await change('closed_at = now()');

      await post(textMessage('Hola otra vez'));

      const conversations = await rows<ConversationRow>('conversations');
      expect(conversations.filter(({ closed_at }) => closed_at === null)).toHaveLength(1);
      expect(conversations).toHaveLength(2);
      expect(await rows('customers')).toHaveLength(1);
    });

    it('takes the time of the customer from Meta, and a late message does not turn it back', async () => {
      clock.set(after(60));
      await post(textMessage('Segundo', { at: after(30) }));
      expect((await onlyConversation()).last_customer_message_at).toEqual(after(30));

      await post(textMessage('Primero', { at: after(10) }));
      expect((await onlyConversation()).last_customer_message_at).toEqual(after(30));

      await post(textMessage('Del futuro', { at: after(9_999) }));
      expect((await onlyConversation()).last_customer_message_at).toEqual(after(60));
    });

    it('stores the message in the restaurant whose number received it', async () => {
      const other = await createRestaurant(db.owner);

      await post(textMessage('Para el primero'));
      await post(textMessage('Para el otro', { to: other.phoneNumberId }));

      expect(await rows('messages')).toMatchObject([{ text: 'Para el primero' }]);
      expect(await rows('messages', other.restaurantId)).toMatchObject([{ text: 'Para el otro' }]);
      expect(await rows('customers', other.restaurantId)).toMatchObject([{ phone }]);
    });

    it('accepts and reports a message for a number of nobody', async () => {
      expect((await post(textMessage('Hola', { to: 'unknown-number' }))).status).toBe(200);
      expect(logs).toMatchObject([{ level: 'error', reason: 'unknown_number', count: 1 }]);
    });

    it('counts the delivery statuses of a number of nobody', async () => {
      const status = { messageId: 'wamid.1', status: 'read', to: phone, at: START } as const;

      expect((await post(deliveryStatus({ ...status, phoneNumberId: 'unknown' }))).status).toBe(
        200,
      );
      expect(logs).toMatchObject([{ level: 'error', reason: 'unknown_number', count: 1 }]);
    });

    it('accepts and reports what it cannot read', async () => {
      const webhook = textMessage('Hola');
      delete webhook.entry[0]?.changes[0]?.value.metadata;

      expect((await post(webhook)).status).toBe(200);
      expect(logs).toMatchObject([{ level: 'error', reason: 'unreadable', count: 1 }]);
    });

    it('accepts and reports a customer whose phone WhatsApp hides', async () => {
      const webhook = textMessage('Hola');
      const messages = webhook.entry[0]?.changes[0]?.value.messages as Record<string, unknown>[];
      delete messages[0]?.from;

      expect((await post(webhook)).status).toBe(200);
      expect(logs).toMatchObject([
        { level: 'error', restaurant_id: restaurantId, reason: 'missing_phone' },
      ]);
    });

    it('asks Meta to repeat what could not be stored, without losing or crossing the rest', async () => {
      const fromAnother = inboundMessage({
        from: `${phone}9`,
        at: START,
        phoneNumberId,
        content: { type: 'text', text: { body: 'De otro cliente' } },
      });
      const webhook = textMessage('Este falla');
      webhook.entry.push(...textMessage('Y este va después').entry, ...fromAnother.entry);
      const refuseOne = "IF NEW.text = 'Este falla' THEN RAISE EXCEPTION 'refused'; END IF";
      await refuseMessages(refuseOne, async () => {
        expect((await post(webhook)).status).toBe(503);
        // The bot must not answer the second one of a customer without the first.
        expect(await rows('messages')).toMatchObject([{ text: 'De otro cliente' }]);
      });

      expect((await post(webhook)).status).toBe(200);
      expect(await rows('messages')).toMatchObject([
        { text: 'De otro cliente' },
        { text: 'Este falla' },
        { text: 'Y este va después' },
      ]);
    });

    it('undoes the customer and the conversation if the message is not stored', async () => {
      await refuseMessages("RAISE EXCEPTION 'refused'", async () => {
        expect((await post(textMessage('Hola'))).status).toBe(503);
      });

      expect(await rows('customers')).toEqual([]);
      expect(await rows('conversations')).toEqual([]);
    });

    it('answers with an error when there is no database, so that Meta tries again', async () => {
      const { started, address } = await startApp(CONFIG, undefined);
      try {
        expect((await post(textMessage('Hola'), { to: address })).status).toBe(503);
      } finally {
        await started.close();
      }
    });
  });

  describe('delivery statuses', () => {
    const sentMessage = async () => {
      await post(textMessage('Hola'));
      const { id: conversationId } = await onlyConversation();
      const { outboxMessageId } = await app.get(Database).withRestaurant(restaurantId, (context) =>
        outbox.enqueue(context, {
          conversationId,
          text: 'Hola',
          origin: { kind: 'turn', turnId: crypto.randomUUID(), tokens: 0 },
        }),
      );
      return { outboxMessageId, whatsappMessageId: outbox.markSent(outboxMessageId) };
    };

    const report = async (
      messageId: string,
      status: 'sent' | 'delivered' | 'read' | 'failed',
      to = phoneNumberId,
    ) => {
      const response = await post(
        deliveryStatus({ messageId, status, to: phone, at: clock.now(), phoneNumberId: to }),
      );
      return response.status;
    };

    it('T-37: a repeated or late status does not replace a newer one', async () => {
      const { outboxMessageId, whatsappMessageId } = await sentMessage();
      const statusAfter = async (status: 'sent' | 'delivered' | 'read' | 'failed') => {
        expect(await report(whatsappMessageId, status)).toBe(200);
        return outbox.find(outboxMessageId).status;
      };

      expect(await statusAfter('delivered')).toBe('delivered');
      expect(await statusAfter('sent')).toBe('delivered');
      expect(await statusAfter('read')).toBe('read');
      expect(await statusAfter('delivered')).toBe('read');
      expect(await statusAfter('failed')).toBe('read');
    });

    it('accepts the status of a message that we did not send', async () => {
      expect(await report('wamid.NOBODY', 'read')).toBe(200);
    });

    it('does not change a message of another restaurant', async () => {
      const { outboxMessageId, whatsappMessageId } = await sentMessage();
      const other = await createRestaurant(db.owner);

      expect(await report(whatsappMessageId, 'read', other.phoneNumberId)).toBe(200);
      expect(outbox.find(outboxMessageId).status).toBe('sent');
    });

    it('asks Meta to repeat a status that could not be recorded', async () => {
      const { whatsappMessageId } = await sentMessage();
      const original = outbox.recordDeliveryStatus.bind(outbox);
      outbox.recordDeliveryStatus = () => Promise.reject(new Error('Se cae'));
      try {
        expect(await report(whatsappMessageId, 'read')).toBe(503);
      } finally {
        outbox.recordDeliveryStatus = original;
      }
    });
  });

  describe('alert of the panel', () => {
    it('F-24 says once that the customer wrote, whoever attends them', async () => {
      const first = textMessage('Hola');
      await post(first);
      await post(first);
      const { id: conversationId } = await onlyConversation();
      const alert = { kind: 'customer_message_received', conversationId };
      expect(alerts.published).toEqual([{ restaurantId, alert }]);

      await change("mode = 'human', turn_pending_since = NULL, turn_ready_at = NULL");
      await post(textMessage('¿Hay alguien?'));

      expect(alerts.published).toEqual([
        { restaurantId, alert },
        { restaurantId, alert },
      ]);
    });

    it('is not published apart from its message', async () => {
      const publish = alerts.publish.bind(alerts);
      alerts.publish = () => Promise.reject(new Error('Se cae'));
      try {
        expect((await post(textMessage('Hola'))).status).toBe(503);
      } finally {
        alerts.publish = publish;
      }

      expect(await rows('messages')).toEqual([]);
    });
  });

  it('writes nothing of the customer in the logs, even when Postgres repeats it in its error', async () => {
    await refuseMessages("RAISE EXCEPTION '% %', NEW.text, NEW.whatsapp_message_id", async () => {
      await post(textMessage('Dos hamburguesas a la Calle 1'));
    });

    expect(logs).toMatchObject([{ level: 'error', restaurant_id: restaurantId }]);
    const written = JSON.stringify(logs);
    expect(written).not.toContain('hamburguesas');
    expect(written).not.toContain(phone);
    expect(written).not.toContain('wamid');
  });

  afterEach(async () => {
    // Every pending turn of these tests belongs to its own restaurant: leave none for the next one.
    await change('turn_pending_since = NULL, turn_ready_at = NULL');
  });
});
