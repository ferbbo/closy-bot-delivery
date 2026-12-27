import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import type {
  DeliveryStatusUpdate,
  MessageOrigin,
  Outbox,
} from '../../../src/modules/outbox/outbox.js';
import type { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { OutboxStatus } from '../../../src/platform/database/generated/enums.js';
import type { ContractHarness } from './harness.js';

export interface OutboxHarness extends ContractHarness {
  outbox: Outbox;
  /** The ones the outbox publishes to. */
  alerts: FakePanelAlerts;
  createConversation: (restaurantId: string) => Promise<string>;
  createStaffUser: (restaurantId: string) => Promise<string>;
  /** Leaves the message as after Meta accepts it, and returns the id that Meta gave it. */
  send: (restaurantId: string, outboxMessageId: string) => Promise<string>;
  statusOf: (restaurantId: string, outboxMessageId: string) => Promise<OutboxStatus>;
}

const turn = (turnId: string = randomUUID()): MessageOrigin => ({
  kind: 'turn',
  turnId,
  tokens: 120,
});

/** What every implementation of `Outbox` must meet. */
export function describeOutboxContract(name: string, create: () => Promise<OutboxHarness>): void {
  describe(`contract of the outbox: ${name}`, () => {
    let harness: OutboxHarness;
    let restaurantId: string;
    let conversationId: string;

    beforeAll(async () => {
      harness = await create();
      restaurantId = await harness.createRestaurant();
      conversationId = await harness.createConversation(restaurantId);
    });

    afterAll(async () => {
      await harness.close();
    });

    const enqueue = (origin: MessageOrigin, text = 'Hola') =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.outbox.enqueue(context, { conversationId, text, origin }),
      );

    const record = (update: DeliveryStatusUpdate, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.outbox.recordDeliveryStatus(context, update),
      );

    const sentMessage = async () => {
      const { outboxMessageId } = await enqueue(turn());
      return {
        outboxMessageId,
        whatsappMessageId: await harness.send(restaurantId, outboxMessageId),
      };
    };

    describe('enqueue', () => {
      it('leaves the message waiting to be sent', async () => {
        const { outboxMessageId, created } = await enqueue(turn());

        expect(created).toBe(true);
        expect(await harness.statusOf(restaurantId, outboxMessageId)).toBe('pending');
      });

      it('writes a repeated origin only once, also in parallel', async () => {
        const origin = turn();
        const both = await Promise.all([enqueue(origin), enqueue(origin)]);
        const third = await enqueue(origin, 'Otro texto');

        expect(both.map(({ created }) => created).sort()).toEqual([false, true]);
        expect(third.created).toBe(false);
        expect(new Set([...both, third].map((message) => message.outboxMessageId)).size).toBe(1);
        expect(new Set([...both, third].map((message) => message.messageId)).size).toBe(1);
      });

      it('does not mix up origins that share an identifier', async () => {
        const id = randomUUID();
        const staffUserId = await harness.createStaffUser(restaurantId);

        for (const origin of [
          turn(id),
          { kind: 'order_notice', orderId: id, status: 'confirmed' },
          { kind: 'order_notice', orderId: id, status: 'cancelled' },
          { kind: 'staff', staffUserId, clickId: id },
        ] satisfies MessageOrigin[]) {
          expect((await enqueue(origin)).created).toBe(true);
        }
      });

      it('does not mix up two restaurants', async () => {
        const origin = turn();
        const otherRestaurantId = await harness.createRestaurant();
        const otherConversationId = await harness.createConversation(otherRestaurantId);
        await enqueue(origin);

        const other = await harness.inRestaurant(otherRestaurantId, (context) =>
          harness.outbox.enqueue(context, {
            conversationId: otherConversationId,
            text: 'Hola',
            origin,
          }),
        );

        expect(other.created).toBe(true);
      });

      it.each([
        ['empty', ''],
        ['blank', ' \n '],
        ['too long', 'a'.repeat(4_097)],
      ])('refuses a text that Meta would refuse: %s', async (_name, text) => {
        await expect(enqueue(turn(), text)).rejects.toThrow('El texto del mensaje no se puede');
      });
    });

    describe('recordDeliveryStatus', () => {
      it.each<{ arrive: ('sent' | 'delivered' | 'read' | 'failed')[]; end: OutboxStatus }>([
        { arrive: ['sent'], end: 'sent' },
        { arrive: ['delivered', 'read'], end: 'read' },
        { arrive: ['read', 'delivered', 'sent'], end: 'read' },
        { arrive: ['delivered', 'sent'], end: 'delivered' },
        { arrive: ['delivered', 'failed'], end: 'delivered' },
        { arrive: ['failed', 'sent', 'delivered'], end: 'failed' },
      ])('T-37 only moves forward: $arrive ends as $end', async ({ arrive, end }) => {
        const { outboxMessageId, whatsappMessageId } = await sentMessage();

        for (const status of arrive) {
          await record(
            status === 'failed'
              ? { whatsappMessageId, status, errorCode: '131026' }
              : { whatsappMessageId, status },
          );
        }

        expect(await harness.statusOf(restaurantId, outboxMessageId)).toBe(end);
      });

      it('T-37 says whether the status changed anything', async () => {
        const { whatsappMessageId } = await sentMessage();

        expect(await record({ whatsappMessageId, status: 'delivered' })).toBe('recorded');
        expect(await record({ whatsappMessageId, status: 'delivered' })).toBe('ignored');
        expect(await record({ whatsappMessageId, status: 'sent' })).toBe('ignored');
      });

      it('T-37 keeps the newest of two that arrive in parallel', async () => {
        const { outboxMessageId, whatsappMessageId } = await sentMessage();

        await Promise.all([
          record({ whatsappMessageId, status: 'read' }),
          record({ whatsappMessageId, status: 'delivered' }),
        ]);

        expect(await harness.statusOf(restaurantId, outboxMessageId)).toBe('read');
      });

      it('alerts the panel once when Meta reports a failure', async () => {
        const { outboxMessageId, whatsappMessageId } = await sentMessage();
        const failure = { whatsappMessageId, status: 'failed', errorCode: null } as const;

        expect(await record(failure)).toBe('recorded');
        expect(await record(failure)).toBe('ignored');

        expect(
          harness.alerts.published.filter(
            ({ alert }) =>
              alert.kind === 'outbox_message_failed' && alert.outboxMessageId === outboxMessageId,
          ),
        ).toEqual([
          {
            restaurantId,
            alert: { kind: 'outbox_message_failed', outboxMessageId, conversationId },
          },
        ]);
      });

      it('does not know a message of nobody nor one of another restaurant', async () => {
        const { outboxMessageId, whatsappMessageId } = await sentMessage();
        const otherRestaurantId = await harness.createRestaurant();

        expect(await record({ whatsappMessageId: 'wamid.NOBODY', status: 'read' })).toBe(
          'unknown_message',
        );
        expect(await record({ whatsappMessageId, status: 'read' }, otherRestaurantId)).toBe(
          'unknown_message',
        );
        expect(await harness.statusOf(restaurantId, outboxMessageId)).toBe('sent');
      });
    });
  });
}
