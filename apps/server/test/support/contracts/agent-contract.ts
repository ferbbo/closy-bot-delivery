import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from '@jest/globals';

import type { Agent } from '../../../src/modules/agent/agent.js';
import type { Cart } from '../../../src/modules/cart/cart.js';
import {
  type EscalationReason,
  escalationReasonSchema,
} from '../../../src/modules/escalation/escalation.js';
import { messageTextSchema } from '../../../src/modules/outbox/outbox.js';
import type { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { MESSAGE_TEXT_LIMIT, TURN_LIMIT_MS } from '../../../src/platform/config/limits.js';
import { agentTurn } from '../agent-turn.js';

/** What the model and the tools will do in the next turn. */
export interface AgentHarness {
  agent: Agent;
  clock: FakeClock;
  /** The model answers at once, without tools, and spends these tokens. */
  willReply: (text: string, tokens?: number) => void;
  /** A tool leaves this cart with its summary, and then the model answers this. */
  willSummarize: (prepared: { cart: Cart; summary: string; text: string }) => void;
  /** A tool accepts that the customer confirmed this cart. */
  willConfirm: (cart: Cart) => void;
  /** A tool changes the cart, and another one asks for a person. */
  willEscalate: (reason: EscalationReason, cart: Cart) => void;
  /** Neither the model nor its backup answers. */
  willFail: () => void;
}

/** What it has inside does not matter to the agent, which only carries it. */
const cart = (): Cart => ({
  id: randomUUID(),
  conversationId: randomUUID(),
  items: [],
  delivery: null,
  paymentMethod: 'cash',
  editsOrderId: null,
  shownSummary: 'fingerprint',
  newSummary: null,
});

const SUMMARY = '1 × Papas a la francesa: $8.000\nDomicilio a Calle 1: $5.000\n*Total: $13.000*';

/** What every implementation of `Agent` must meet. */
export function describeAgentContract(name: string, create: () => AgentHarness): void {
  describe(`contract of the agent: ${name}`, () => {
    let harness: AgentHarness;

    beforeEach(() => {
      harness = create();
    });

    const respond = () => harness.agent.respond(agentTurn({ clock: harness.clock }));

    it('answers with a text that can be sent, and says what it spent', async () => {
      harness.willReply('¡Hola! ¿Qué te provoca hoy?', 120);

      expect(await respond()).toEqual({
        outcome: 'finished',
        ending: { kind: 'reply', text: '¡Hola! ¿Qué te provoca hoy?' },
        changes: { cart: null, cancelledOrderId: null },
        stalled: false,
        tokens: 120,
        outputTokens: 0,
      });
    });

    it.each([
      ['short', SUMMARY],
      ['as long as a message admits', `${SUMMARY}\n`.padEnd(MESSAGE_TEXT_LIMIT, '.')],
    ])('carries the summary complete, once, in a text that can be sent: %s', async (_, summary) => {
      const summarized = cart();
      harness.willSummarize({ cart: summarized, summary, text: 'Así va tu pedido. ¿Lo confirmo?' });

      const result = await respond();

      expect(result).toMatchObject({
        outcome: 'finished',
        ending: { kind: 'reply' },
        changes: { cart: summarized },
      });
      const text = 'ending' in result && 'text' in result.ending ? result.ending.text : '';
      expect(text.split(summary)).toHaveLength(2);
      expect(messageTextSchema.safeParse(text).success).toBe(true);
    });

    it('keeps what the model wrote next to the summary, if both fit', async () => {
      const text = 'Así va tu pedido. ¿Lo confirmo?';
      harness.willSummarize({ cart: cart(), summary: SUMMARY, text });

      expect(await respond()).toMatchObject({
        ending: { kind: 'reply', text: expect.stringContaining(text) as unknown },
      });
    });

    it('ends with the cart that the customer confirmed, without a text of its own', async () => {
      const confirmed = cart();
      harness.willConfirm(confirmed);

      expect(await respond()).toMatchObject({
        outcome: 'finished',
        ending: { kind: 'confirm', cart: confirmed },
        changes: { cart: null },
      });
    });

    it.each(escalationReasonSchema.options)(
      'ends when a person is needed, and keeps the changes: %s',
      async (reason) => {
        const changed = cart();
        harness.willEscalate(reason, changed);

        expect(await respond()).toMatchObject({
          outcome: 'finished',
          ending: { kind: 'escalate', reason },
          changes: { cart: changed },
        });
      },
    );

    it('says so when no model answers', async () => {
      harness.willFail();

      expect(await respond()).toMatchObject({ outcome: 'failed' });
    });

    it('says so when the turn has no time left', async () => {
      harness.willReply('Muy tarde');
      const turn = agentTurn({ clock: harness.clock });
      harness.clock.advance(TURN_LIMIT_MS);

      expect(await harness.agent.respond(turn)).toEqual({
        outcome: 'failed',
        tokens: 0,
        outputTokens: 0,
      });
    });

    it('starts each turn without what the previous one prepared', async () => {
      harness.willSummarize({ cart: cart(), summary: SUMMARY, text: '¿Lo confirmo?' });
      await respond();
      harness.willReply('Abrimos a las 11');

      expect(await respond()).toMatchObject({
        ending: { kind: 'reply', text: 'Abrimos a las 11' },
        changes: { cart: null, cancelledOrderId: null },
      });
    });
  });
}
