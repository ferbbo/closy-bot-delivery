import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { Conversations } from '../../../../src/modules/escalation/conversations.js';
import {
  Escalation,
  type EscalationReason,
} from '../../../../src/modules/escalation/escalation.js';
import type { FakeThreadMessage } from '../../../../src/modules/escalation/fake-conversations.js';
import { PostgresConversations } from '../../../../src/modules/escalation/postgres-conversations.js';
import { PostgresEscalation } from '../../../../src/modules/escalation/postgres-escalation.js';
import { PanelDestination } from '../../../../src/modules/kitchen/panel-destination.js';
import { PostgresKitchen } from '../../../../src/modules/kitchen/postgres-kitchen.js';
import { Orders } from '../../../../src/modules/orders/orders.js';
import { PostgresOrders } from '../../../../src/modules/orders/postgres-orders.js';
import { Outbox } from '../../../../src/modules/outbox/outbox.js';
import { PostgresOutbox } from '../../../../src/modules/outbox/postgres-outbox.js';
import type { StaffSession } from '../../../../src/panel/access/panel-access.js';
import type {
  ChatView,
  ConversationView,
  ThreadPageView,
} from '../../../../src/panel/conversations/api.js';
import {
  ConversationsController,
  FREE_TEXT_MS,
} from '../../../../src/panel/conversations/conversations.controller.js';
import { StaffNames } from '../../../../src/panel/staff-names/staff-names.js';
import { FakePanelAlerts } from '../../../../src/platform/alerts/fake-panel-alerts.js';
import { Clock } from '../../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../../src/platform/clock/fake-clock.js';
import { THREAD_PAGE_SIZE } from '../../../../src/platform/config/limits.js';
import type { RestaurantContext } from '../../../../src/platform/database/database.js';
import { FakeBucket } from '../../../../src/platform/storage/fake-bucket.js';
import { newTurn } from '../../../support/contracts/orders-harness.js';
import { type PanelApp, startPanelApp } from '../../../support/panel/panel-app.js';
import { storeMessage } from '../../escalation/thread-fixtures.js';
import { createDraft, createMenu, loggerTo } from '../../orders/order-fixtures.js';
import { createConversation, createRestaurant, createStaffUser } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

/** The routes over HTTP, with the real modules and Postgres. */
describe('/api/panel/conversations', () => {
  const start = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(start);
  const alerts = new FakePanelAlerts();
  const logger = loggerTo([], clock);
  const outbox = new PostgresOutbox(alerts, clock);
  const escalation = new PostgresEscalation(outbox, alerts, clock, logger);
  const kitchen = new PostgresKitchen(new PanelDestination(alerts), clock);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
  let db: TestDatabase;
  let app: PanelApp;
  let restaurantId: string;
  let conversationId: string;
  let customerId: string;
  let ana: StaffSession;
  let luis: StaffSession;
  let phones = 573_200_000_000;

  beforeAll(async () => {
    db = await createTestDatabase();
    app = await startPanelApp({
      controllers: [ConversationsController],
      providers: [
        StaffNames,
        {
          provide: Conversations,
          useValue: new PostgresConversations(logger, new FakeBucket()),
        },
        { provide: Escalation, useValue: escalation },
        { provide: Outbox, useValue: outbox },
        { provide: Orders, useValue: orders },
        { provide: Clock, useValue: clock },
      ],
      database: db.database,
      clock,
    });
  });

  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(start);
    ({ restaurantId } = await createRestaurant(db.owner));
    ({ conversationId, customerId } = await open());
    ana = await addStaff('Ana');
    luis = await addStaff('Luis');
    alerts.published.length = 0;
  });

  const addStaff = async (name: string): Promise<StaffSession> => {
    const staffUserId = await createStaffUser(db.owner, restaurantId);
    await db.owner.query('UPDATE staff_users SET name = $2 WHERE id = $1', [staffUserId, name]);
    return app.access.add({ restaurantId, staffUserId, name });
  };

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const open = () =>
    inRestaurant((context) => createConversation(context, (phones += 1).toString()));

  const receive = (message: Partial<FakeThreadMessage> = {}, id = conversationId) => {
    clock.advance(1_000);
    return inRestaurant((context) =>
      storeMessage(context, id, { author: 'customer', text: 'Hola', ...message }, clock.now()),
    );
  };

  const escalate = (reason: EscalationReason, id = conversationId) =>
    inRestaurant((context) =>
      escalation.escalate(context, { conversationId: id, reason, notice: null }),
    );

  const close = () =>
    db.owner.query('UPDATE conversations SET closed_at = now() WHERE id = $1', [conversationId]);

  const list = async (as = ana) =>
    (await app.request('conversations', { as })).body as ConversationView[];
  const get = (path = conversationId, as = ana) => app.request(`conversations/${path}`, { as });
  const chat = async () => (await get()).body as ChatView;
  const attend = (mode: string, as = ana) =>
    app.request(`conversations/${conversationId}/attention`, {
      as,
      method: 'PUT',
      body: { mode },
    });
  const write = (body: unknown, as = ana, id = conversationId) =>
    app.request(`conversations/${id}/messages`, { as, method: 'POST', body });

  const queued = () =>
    inRestaurant(({ tx }) =>
      tx.outboxMessage.findMany({
        where: { restaurantId, conversationId },
        orderBy: { sequence: 'asc' },
        select: { text: true, status: true },
      }),
    );

  describe('GET conversations', () => {
    it('F-11 brings why each one waits, and who has it', async () => {
      const taken = await open();
      const withBot = await open();
      await receive({}, withBot.conversationId);
      await receive({}, taken.conversationId);
      await escalate('sensitive_topic', taken.conversationId);
      await inRestaurant((context) =>
        escalation.take(context, {
          conversationId: taken.conversationId,
          staffUserId: luis.staffUserId,
        }),
      );
      await receive({ text: 'Quiero hablar con alguien' });
      await escalate('customer_request');

      expect(await list()).toMatchObject([
        {
          id: conversationId,
          attention: { mode: 'human', reason: 'customer_request', staff: null },
          acceptsText: true,
          isUnreachable: false,
          lastMessage: { author: 'customer', text: 'Quiero hablar con alguien', delivery: null },
        },
        {
          id: taken.conversationId,
          attention: {
            mode: 'human',
            reason: 'sensitive_topic',
            staff: { staffUserId: luis.staffUserId, name: 'Luis' },
          },
        },
      ]);
    });

    it('F-19 brings the one whose last message did not arrive, also with the bot', async () => {
      await receive({ author: 'bot', text: 'Tu pedido va en camino', delivery: 'failed' });

      expect(await list()).toMatchObject([
        { id: conversationId, attention: { mode: 'bot' }, isUnreachable: true },
      ]);
    });
  });

  describe('GET conversations/:id', () => {
    it('F-24 brings the whole thread, in pages', async () => {
      const ids: string[] = [];
      for (let count = 0; count <= THREAD_PAGE_SIZE; count += 1) {
        ids.push(await receive());
      }

      const { thread } = await chat();
      expect(thread.hasOlder).toBe(true);
      expect(thread.messages.map(({ id }) => id)).toEqual(ids.slice(1));

      const older = await get(`${conversationId}/messages?before=${ids[1] ?? ''}`);
      expect((older.body as ThreadPageView).messages.map(({ id }) => id)).toEqual(ids.slice(0, 1));
      expect(older.body).toMatchObject({ hasOlder: false });
    });

    it('F-24 brings the orders that came out of it', async () => {
      const content = await createMenu(db, restaurantId);
      const place = async (customer?: { customerId: string; conversationId: string }) => {
        const draft = await createDraft(db, restaurantId, content, customer);
        const takenBy = { kind: 'bot', turn: newTurn() } as const;
        return inRestaurant(
          async (context) => (await orders.create(context, { ...draft, takenBy })).order,
        );
      };
      const { id, code } = await place({ customerId, conversationId });
      await place();
      const old = await inRestaurant(({ tx }) =>
        tx.conversation.create({ data: { restaurantId, customerId, closedAt: clock.now() } }),
      );
      await place({ customerId, conversationId: old.id });

      expect((await chat()).orders).toEqual([{ id, code, status: 'confirmed' }]);
    });

    it('P-12 says when Meta no longer delivers a text', async () => {
      expect((await chat()).conversation.acceptsText).toBe(false);

      await receive();
      clock.advance(FREE_TEXT_MS - 1);
      expect((await chat()).conversation.acceptsText).toBe(true);

      clock.advance(1);
      expect((await chat()).conversation.acceptsText).toBe(false);
    });

    it('refuses what is not a conversation, or not a message of it', async () => {
      const stranger = await receive({}, (await open()).conversationId);

      expect((await get('no-es-un-id')).status).toBe(400);
      expect((await get(randomUUID())).status).toBe(404);
      expect((await get(`${conversationId}/messages`)).status).toBe(400);
      expect((await get(`${conversationId}/messages?before=x`)).status).toBe(400);
      expect((await get(`${conversationId}/messages?before=${stranger}`)).status).toBe(404);
    });
  });

  it('F-24 links to an image and to a voice note, and to nothing else', async () => {
    const audio = await receive({ kind: 'audio', text: 'Dos perros', hasFile: true });
    const image = await receive({ kind: 'image', text: null });

    const { status, body } = await get(`files/${audio}`);
    expect(status).toBe(200);
    expect((body as { url: string }).url).toContain(`restaurantes/${restaurantId}/${audio}`);
    expect((await get(`files/${image}`)).status).toBe(404);
    expect((await get('files/x')).status).toBe(400);
  });

  describe('PUT conversations/:id/attention', () => {
    it('F-24 pauses the bot, and gives the conversation back to it', async () => {
      await receive();

      const taken = await attend('human');
      expect(taken).toMatchObject({
        status: 200,
        body: {
          conversation: { attention: { mode: 'human', reason: null, staff: { name: 'Ana' } } },
        },
      });
      expect((await attend('human')).status).toBe(200);

      expect(await attend('bot', luis)).toMatchObject({
        status: 200,
        body: { conversation: { attention: { mode: 'bot' } } },
      });
      expect((await attend('bot')).status).toBe(200);
      expect(await list()).toEqual([]);
      expect(alerts.published.map(({ alert }) => alert.kind)).toEqual([
        'conversation_changed',
        'conversation_changed',
      ]);
    });

    it('of two at once, one gets it and the other learns who has it', async () => {
      const answers = await Promise.all(
        [ana, luis].map(async (as) => ({ as, answer: await attend('human', as) })),
      );

      const winner = answers.find(({ answer }) => answer.status === 200);
      const loser = answers.find(({ answer }) => answer.status === 409);
      expect(loser?.answer.body).toMatchObject({
        code: 'taken_by_other',
        chat: { conversation: { attention: { staff: { name: winner?.as.name } } } },
      });
    });

    it('does not change a closed one, nor to another mode', async () => {
      expect((await attend('nobody')).status).toBe(400);
      await close();

      for (const mode of ['human', 'bot']) {
        expect(await attend(mode)).toMatchObject({
          status: 409,
          body: { code: 'closed', chat: { conversation: { isOpen: false } } },
        });
      }
    });
  });

  describe('POST conversations/:id/messages', () => {
    it('F-24 sends it by the outbox, with who wrote it, and the bot is quiet', async () => {
      await receive();

      const sent = await write({ clickId: randomUUID(), text: 'Hola, soy Ana' });

      expect(sent).toMatchObject({
        status: 200,
        body: { conversation: { attention: { mode: 'human', staff: { name: 'Ana' } } } },
      });
      expect((sent.body as ChatView).thread.messages.at(-1)).toMatchObject({
        author: 'staff',
        staffName: 'Ana',
        text: 'Hola, soy Ana',
        delivery: 'pending',
      });
      expect(await queued()).toEqual([{ text: 'Hola, soy Ana', status: 'pending' }]);
    });

    it('T-38 the same click, repeated, is a single message', async () => {
      const click = { clickId: randomUUID(), text: 'Ya sale tu pedido' };

      const answers = await Promise.all([write(click), write(click), write(click)]);
      answers.push(await write(click));

      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect(await queued()).toHaveLength(1);
      expect((await chat()).thread.messages).toHaveLength(1);

      await write({ ...click, clickId: randomUUID() });
      expect(await queued()).toHaveLength(2);
    });

    it('writes nothing in the one that another person has, or that is closed', async () => {
      await attend('human', luis);
      const text = 'Hola';

      expect(await write({ clickId: randomUUID(), text })).toMatchObject({
        status: 409,
        body: {
          code: 'taken_by_other',
          chat: { conversation: { attention: { staff: { name: 'Luis' } } } },
        },
      });
      await close();
      expect(await write({ clickId: randomUUID(), text }, luis)).toMatchObject({
        status: 409,
        body: { code: 'closed' },
      });
      expect(await queued()).toEqual([]);
    });

    it('refuses a text that Meta would not take, and leaves the bot attending', async () => {
      const clickId = randomUUID();
      for (const text of [undefined, '', '  \n', '\u200b', 'a'.repeat(4_097)]) {
        expect(await write({ clickId, text })).toMatchObject({
          status: 400,
          body: { fields: ['text'] },
        });
      }
      expect((await write({ clickId: 'x', text: 'Hola' })).status).toBe(400);
      expect((await write({ clickId, text: 'Hola' }, ana, randomUUID())).status).toBe(404);
      expect((await chat()).conversation.attention).toEqual({ mode: 'bot' });
    });
  });

  it('T-34 T-36 another restaurant does not see nor touch anything', async () => {
    const messageId = await receive({ kind: 'image', hasFile: true });
    await escalate('customer_request');
    const other = await createRestaurant(db.owner);
    const stranger = app.access.add({
      restaurantId: other.restaurantId,
      staffUserId: other.staffUserId,
    });

    expect(await list(stranger)).toEqual([]);
    const answers = await Promise.all([
      get(conversationId, stranger),
      get(`${conversationId}/messages?before=${messageId}`, stranger),
      get(`files/${messageId}`, stranger),
      attend('human', stranger),
      attend('bot', stranger),
      write({ clickId: randomUUID(), text: 'Hola' }, stranger),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404, 404]);
    expect(await list()).toMatchObject([
      { attention: { mode: 'human', reason: 'customer_request', staff: null } },
    ]);
    expect(await queued()).toEqual([]);
  });
});
