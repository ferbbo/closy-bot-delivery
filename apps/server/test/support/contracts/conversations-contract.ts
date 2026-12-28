import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Conversations } from '../../../src/modules/escalation/conversations.js';
import type { Escalation } from '../../../src/modules/escalation/escalation.js';
import type { FakeThreadMessage } from '../../../src/modules/escalation/fake-conversations.js';
import type { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { THREAD_PAGE_SIZE } from '../../../src/platform/config/limits.js';
import type { ContractHarness } from './harness.js';

export interface ConversationsHarness extends ContractHarness {
  conversations: Conversations;
  /** Over the same conversations. */
  escalation: Escalation;
  /** The one that dates the messages. */
  clock: FakeClock;
  createStaffUser: (restaurantId: string) => Promise<string>;
  /** Open, with the bot and without messages. */
  createConversation: (
    restaurantId: string,
    customer: { name: string | null; phone: string },
  ) => Promise<string>;
  closeConversation: (restaurantId: string, conversationId: string) => Promise<void>;
  /**
   * As it is stored: one that is not of the customer has its row in the outbox, `sent` unless it
   * says something else. Two at the same instant keep the order in which they were written.
   */
  writeMessage: (
    restaurantId: string,
    conversationId: string,
    message: FakeThreadMessage,
  ) => Promise<string>;
}

let lastPhone = 573_100_000_000;

/** What every implementation of `Conversations` must meet. */
export function describeConversationsContract(
  name: string,
  create: () => Promise<ConversationsHarness>,
): void {
  describe(`contract of the conversations: ${name}`, () => {
    let harness: ConversationsHarness;
    let restaurantId: string;
    let otherRestaurantId: string;
    let staffUserId: string;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      otherRestaurantId = await harness.createRestaurant();
      staffUserId = await harness.createStaffUser(restaurantId);
    });

    const open = (name: string | null = null, inRestaurant = restaurantId) =>
      harness.createConversation(inRestaurant, { name, phone: (lastPhone += 1).toString() });

    /** A second later than the previous one. */
    const write = (conversationId: string, message: FakeThreadMessage) => {
      harness.clock.advance(1_000);
      return harness.writeMessage(restaurantId, conversationId, message);
    };

    const take = (conversationId: string) =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.escalation.take(context, { conversationId, staffUserId }),
      );

    const escalate = (conversationId: string) =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.escalation.escalate(context, {
          conversationId,
          reason: 'customer_request',
          notice: null,
        }),
      );

    const get = (conversationId: string, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.conversations.get(context, conversationId),
      );

    const listed = async (inRestaurant = restaurantId) => {
      const list = await harness.inRestaurant(inRestaurant, (context) =>
        harness.conversations.listForPanel(context),
      );
      return list.map(({ id }) => id);
    };

    const thread = (
      conversationId: string,
      options?: { before: string },
      inRestaurant = restaurantId,
    ) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.conversations.thread(context, conversationId, options),
      );

    const fileUrl = (messageId: string, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.conversations.fileUrl(context, messageId),
      );

    describe('one conversation', () => {
      it('says who the customer is and who attends them', async () => {
        const phone = (lastPhone += 1).toString();
        const id = await harness.createConversation(restaurantId, { name: 'María <b>', phone });

        const summary = await get(id);
        expect(summary).toMatchObject({
          id,
          customer: { name: 'María <b>', phone },
          attention: { mode: 'bot' },
          isOpen: true,
          lastCustomerMessageAt: null,
          lastMessage: null,
          isUnreachable: false,
        });
        expect(summary?.customer.id).toEqual(expect.any(String));

        await escalate(id);
        expect(await get(id)).toMatchObject({
          attention: { mode: 'human', reason: 'customer_request', staffUserId: null },
        });
        await take(id);
        expect(await get(id)).toMatchObject({
          attention: { mode: 'human', reason: 'customer_request', staffUserId },
        });
      });

      it('brings its last message, and when the customer last wrote', async () => {
        const id = await open();
        await write(id, { author: 'customer', text: 'Hola' });
        const lastCustomerMessageAt = harness.clock.now();
        const lastId = await write(id, { author: 'bot', text: '¿Qué te provoca?' });

        expect(await get(id)).toMatchObject({
          lastCustomerMessageAt,
          lastMessage: { id: lastId, author: 'bot', text: '¿Qué te provoca?', delivery: 'sent' },
        });
      });

      it('can be read once it is closed', async () => {
        const id = await open();
        await write(id, { author: 'customer', text: 'Hola' });
        await harness.closeConversation(restaurantId, id);

        expect(await get(id)).toMatchObject({ isOpen: false });
        expect(await thread(id)).toMatchObject({ messages: [{ text: 'Hola' }] });
      });

      it('is unreachable while the last message sent to them is the one that failed', async () => {
        const id = await open();
        await write(id, { author: 'bot', text: 'Tu pedido va en camino', delivery: 'failed' });
        expect(await get(id)).toMatchObject({ isUnreachable: true });

        await write(id, { author: 'customer', text: '¿Hola?' });
        expect(await get(id)).toMatchObject({ isUnreachable: true });

        await write(id, { author: 'staff', text: 'Aquí estamos', staffUserId, delivery: 'read' });
        expect(await get(id)).toMatchObject({ isUnreachable: false });
      });
    });

    describe('the list', () => {
      it('has the ones that need somebody, from the newest message', async () => {
        const [taken, waiting, unreachable, withBot, closed] = [
          await open(),
          await open(),
          await open(),
          await open(),
          await open(),
        ];
        for (const id of [waiting, taken, withBot, closed]) {
          await write(id, { author: 'customer', text: 'Hola' });
        }
        await write(unreachable, { author: 'bot', text: 'Hola', delivery: 'failed' });
        await write(closed, { author: 'bot', text: 'Hola', delivery: 'failed' });
        await escalate(waiting);
        await take(taken);
        await harness.closeConversation(restaurantId, closed);

        expect(await listed()).toEqual([unreachable, taken, waiting]);

        await write(waiting, { author: 'customer', text: '¿Hay alguien?' });
        expect(await listed()).toEqual([waiting, unreachable, taken]);
      });

      it('forgets the one that goes back to the bot', async () => {
        const id = await open();
        await take(id);
        await harness.inRestaurant(restaurantId, (context) =>
          harness.escalation.release(context, { conversationId: id, staffUserId }),
        );

        expect(await listed()).toEqual([]);
      });

      it('has nothing of another restaurant', async () => {
        await take(await open());

        expect(await listed(otherRestaurantId)).toEqual([]);
      });
    });

    describe('the thread', () => {
      it('has what everyone wrote, in order', async () => {
        const id = await open();
        await write(id, { author: 'customer', kind: 'audio', text: 'Dos perros', hasFile: true });
        await write(id, { author: 'bot', text: 'Listo', delivery: 'delivered' });
        await write(id, { author: 'customer', kind: 'image', hasFile: false });
        await write(id, { author: 'staff', text: '<i>Hola</i>', staffUserId, delivery: 'pending' });
        const at = harness.clock.now();

        const page = await thread(id);

        expect(page?.hasOlder).toBe(false);
        expect(page?.messages).toMatchObject([
          {
            author: 'customer',
            kind: 'audio',
            text: 'Dos perros',
            staffUserId: null,
            delivery: null,
            hasFile: true,
          },
          { author: 'bot', kind: 'text', text: 'Listo', delivery: 'delivered', hasFile: false },
          { author: 'customer', kind: 'image', text: null, delivery: null, hasFile: false },
          { author: 'staff', text: '<i>Hola</i>', staffUserId, delivery: 'pending', at },
        ]);
      });

      it('comes in pages, without repeating or skipping any, even at the same instant', async () => {
        const id = await open();
        const written: string[] = [];
        for (let count = 0; count < 2 * THREAD_PAGE_SIZE + 1; count += 1) {
          written.push(
            await harness.writeMessage(restaurantId, id, { author: 'customer', text: 'Hola' }),
          );
        }

        const sizes: number[] = [];
        let read: string[] = [];
        let page = await thread(id);
        while (page) {
          read = [...page.messages.map((message) => message.id), ...read];
          sizes.push(page.messages.length);
          const oldest = page.messages[0];
          page = page.hasOlder && oldest ? await thread(id, { before: oldest.id }) : null;
        }

        expect(read).toEqual(written);
        expect(sizes).toEqual([THREAD_PAGE_SIZE, THREAD_PAGE_SIZE, 1]);
      });

      it('does not say that there are older ones when a page is just full', async () => {
        const id = await open();
        for (let count = 0; count < THREAD_PAGE_SIZE; count += 1) {
          await harness.writeMessage(restaurantId, id, { author: 'customer', text: 'Hola' });
        }

        expect(await thread(id)).toMatchObject({ hasOlder: false });
      });

      it('does not start from a message of another conversation', async () => {
        const [id, other] = [await open(), await open()];
        const foreign = await write(other, { author: 'customer', text: 'Hola' });

        expect(await thread(id)).toEqual({ messages: [], hasOlder: false });
        expect(await thread(id, { before: foreign })).toBeNull();
      });
    });

    it('T-36: links to the files of its messages, and of no other restaurant', async () => {
      const id = await open();
      const [withFile, without] = [
        await write(id, { author: 'customer', kind: 'image', hasFile: true }),
        await write(id, { author: 'customer', kind: 'image', hasFile: false }),
      ];

      expect(await fileUrl(withFile)).toMatch(/^https?:\/\//);
      expect(await fileUrl(without)).toBeNull();
      expect(await fileUrl(randomUUID())).toBeNull();
      expect(await fileUrl(withFile, otherRestaurantId)).toBeNull();
    });

    it('does not find one of another restaurant, nor one that does not exist', async () => {
      const id = await open();

      expect(await get(id, otherRestaurantId)).toBeNull();
      expect(await thread(id, undefined, otherRestaurantId)).toBeNull();
      expect(await get(randomUUID())).toBeNull();
      expect(await thread(randomUUID())).toBeNull();
    });
  });
}
