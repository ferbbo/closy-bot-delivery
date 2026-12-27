import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import {
  type Escalation,
  type EscalationReason,
  escalationReasonSchema,
} from '../../../src/modules/escalation/escalation.js';
import type { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import type { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { ContractHarness } from './harness.js';

/** What the queue of turns knows about a conversation. */
export interface TurnState {
  pending: boolean;
  leased: boolean;
  attempts: number;
  stalledTurns: number;
  turnCount: number;
  tokenCount: number;
}

export interface EscalationHarness extends ContractHarness {
  escalation: Escalation;
  /** The ones the escalation uses. */
  outbox: FakeOutbox;
  alerts: FakePanelAlerts;
  createStaffUser: (restaurantId: string) => Promise<string>;
  /** Open, with the bot in charge and with this queue state. */
  createConversation: (restaurantId: string, turns: TurnState) => Promise<string>;
  turnsOf: (restaurantId: string, conversationId: string) => Promise<TurnState>;
  /** As the orchestrator will do when it ends. */
  closeConversation: (restaurantId: string, conversationId: string) => Promise<void>;
}

const RUNNING: TurnState = {
  pending: true,
  leased: true,
  attempts: 2,
  stalledTurns: 2,
  turnCount: 60,
  tokenCount: 500_000,
};

const turn = () => ({ kind: 'turn', turnId: randomUUID(), tokens: 80 }) as const;

/** What every implementation of `Escalation` must meet. */
export function describeEscalationContract(
  name: string,
  create: () => Promise<EscalationHarness>,
): void {
  describe(`contract of the escalation: ${name}`, () => {
    let harness: EscalationHarness;
    let restaurantId: string;
    let otherRestaurantId: string;
    let conversationId: string;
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
      conversationId = await harness.createConversation(restaurantId, RUNNING);
      staffUserId = await harness.createStaffUser(restaurantId);
    });

    const attention = (inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.escalation.attentionOf(context, conversationId),
      );

    const escalate = (
      reason: EscalationReason = 'customer_request',
      notice: { turn: ReturnType<typeof turn>; text: string | null } | null = {
        turn: turn(),
        text: null,
      },
    ) =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.escalation.escalate(context, { conversationId, reason, notice }),
      );

    const take = (by = staffUserId, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.escalation.take(context, { conversationId, staffUserId: by }),
      );

    const release = (inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.escalation.release(context, conversationId),
      );

    const notices = () =>
      harness.outbox.messages.filter((message) => message.conversationId === conversationId);

    const alerts = () =>
      harness.alerts.published.flatMap((signal) =>
        'conversationId' in signal.alert && signal.alert.conversationId === conversationId
          ? [signal]
          : [],
      );

    const alert = (kind: 'conversation_escalated' | 'conversation_changed') => ({
      restaurantId,
      alert: { kind, conversationId },
    });

    it('starts with the bot in charge', async () => {
      expect(await attention()).toEqual({ mode: 'bot' });
    });

    describe('escalate', () => {
      it.each(escalationReasonSchema.options)(
        'pauses the bot, tells the customer and alerts the panel: %s',
        async (reason) => {
          const origin = turn();
          expect(await escalate(reason, { turn: origin, text: null })).toEqual({ escalated: true });

          expect(await attention()).toEqual({ mode: 'human', reason, staffUserId: null });
          expect(notices()).toMatchObject([{ restaurantId, origin }]);
          expect(alerts()).toEqual([alert('conversation_escalated')]);
        },
      );

      it('sends the text of whoever escalates, if there is one', async () => {
        await escalate('large_order', { turn: turn(), text: 'Un momento, por favor' });

        expect(notices()).toMatchObject([{ text: 'Un momento, por favor' }]);
      });

      it('sends nothing when something else answers the turn', async () => {
        expect(await escalate('large_order', null)).toEqual({ escalated: true });

        expect(notices()).toEqual([]);
        expect(alerts()).toEqual([alert('conversation_escalated')]);
      });

      it('gives a single notice, also in parallel, and keeps the first reason', async () => {
        const both = await Promise.all([escalate('stalled'), escalate('stalled')]);
        expect(both.map(({ escalated }) => escalated).sort()).toEqual([false, true]);
        expect(await escalate('system_failure')).toEqual({ escalated: false });

        expect(await attention()).toMatchObject({ reason: 'stalled' });
        expect(notices()).toHaveLength(1);
        expect(alerts()).toHaveLength(1);
      });

      it('does nothing to a conversation that a person took on their own', async () => {
        await take();

        expect(await escalate()).toEqual({ escalated: false });
        expect(await attention()).toEqual({ mode: 'human', reason: null, staffUserId });
        expect(notices()).toEqual([]);
      });

      it('leaves no turn that could answer', async () => {
        await escalate();

        expect(await harness.turnsOf(restaurantId, conversationId)).toMatchObject({
          pending: false,
          leased: false,
        });
      });

      it('refuses a conversation of another restaurant or a closed one', async () => {
        const request = { conversationId, reason: 'stalled', notice: null } as const;
        await expect(
          harness.inRestaurant(otherRestaurantId, (context) =>
            harness.escalation.escalate(context, request),
          ),
        ).rejects.toThrow('No hay una conversación abierta para escalar');

        await harness.closeConversation(restaurantId, conversationId);
        await expect(escalate()).rejects.toThrow('No hay una conversación abierta para escalar');
        expect(alerts()).toEqual([]);
      });
    });

    describe('take', () => {
      it('keeps the reason of an escalated one, and alerts the panel', async () => {
        await escalate('sensitive_topic');

        expect(await take()).toEqual({ outcome: 'taken' });
        expect(await attention()).toEqual({
          mode: 'human',
          reason: 'sensitive_topic',
          staffUserId,
        });
        expect(alerts()).toEqual([alert('conversation_escalated'), alert('conversation_changed')]);
      });

      it('pauses the bot of one that nobody escalated, without telling the customer', async () => {
        expect(await take()).toEqual({ outcome: 'taken' });

        expect(await attention()).toEqual({ mode: 'human', reason: null, staffUserId });
        expect(await harness.turnsOf(restaurantId, conversationId)).toMatchObject({
          pending: false,
          leased: false,
        });
        expect(notices()).toEqual([]);
      });

      it('gives it to one of two that take it at once, and says who has it', async () => {
        const other = await harness.createStaffUser(restaurantId);

        const both = await Promise.all([take(), take(other)]);

        const winner = both[0].outcome === 'taken' ? staffUserId : other;
        expect(both).toContainEqual({ outcome: 'taken' });
        expect(both).toContainEqual({ outcome: 'taken_by_other', staffUserId: winner });
        expect(await attention()).toMatchObject({ staffUserId: winner });
        expect(alerts()).toHaveLength(1);
      });

      it('can be repeated by who already has it, without another alert', async () => {
        await take();

        expect(await take()).toEqual({ outcome: 'taken' });
        expect(alerts()).toHaveLength(1);
      });

      it('does not find one of another restaurant nor a closed one', async () => {
        const stranger = await harness.createStaffUser(otherRestaurantId);
        expect(await take(stranger, otherRestaurantId)).toEqual({ outcome: 'not_found' });

        await harness.closeConversation(restaurantId, conversationId);
        expect(await take()).toEqual({ outcome: 'not_found' });
        expect(await attention()).toEqual({ mode: 'bot' });
      });
    });

    describe('release', () => {
      it('gives it back to the bot with a turn pending and its counters at zero', async () => {
        await escalate('limit_reached');
        await take();

        expect(await release()).toEqual({ outcome: 'released' });

        expect(await attention()).toEqual({ mode: 'bot' });
        expect(await harness.turnsOf(restaurantId, conversationId)).toEqual({
          pending: true,
          leased: false,
          attempts: 0,
          stalledTurns: 0,
          turnCount: 0,
          tokenCount: 0,
        });
        expect(alerts().at(-1)).toEqual(alert('conversation_changed'));
        expect(notices()).toHaveLength(1);
      });

      it('does not need that somebody took it before', async () => {
        await escalate();

        expect(await release()).toEqual({ outcome: 'released' });
      });

      it('can escalate again later', async () => {
        await escalate('stalled');
        await release();

        expect(await escalate('customer_request')).toEqual({ escalated: true });
        expect(await attention()).toMatchObject({ reason: 'customer_request', staffUserId: null });
      });

      it('does not touch one that the bot already has', async () => {
        expect(await release()).toEqual({ outcome: 'already_with_bot' });

        expect(await harness.turnsOf(restaurantId, conversationId)).toEqual(RUNNING);
        expect(alerts()).toEqual([]);
      });

      it('does not find one of another restaurant nor a closed one', async () => {
        await escalate();
        expect(await release(otherRestaurantId)).toEqual({ outcome: 'not_found' });

        await harness.closeConversation(restaurantId, conversationId);
        expect(await release()).toEqual({ outcome: 'not_found' });
      });
    });

    it('does not tell who attends a conversation of another restaurant', async () => {
      expect(await attention(otherRestaurantId)).toBeNull();
    });
  });
}
