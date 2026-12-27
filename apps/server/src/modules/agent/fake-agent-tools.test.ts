import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { agentTurn } from '../../../test/support/agent-turn.js';
import {
  describeAgentToolsContract,
  toolCall,
} from '../../../test/support/contracts/agent-tools-contract.js';
import type { Cart } from '../cart/cart.js';
import { FakeAgentTools } from './fake-agent-tools.js';

const cart = (summaries: Partial<Pick<Cart, 'shownSummary' | 'newSummary'>>): Cart => ({
  id: randomUUID(),
  conversationId: randomUUID(),
  items: [],
  delivery: null,
  paymentMethod: null,
  editsOrderId: null,
  shownSummary: null,
  newSummary: null,
  ...summaries,
});

describeAgentToolsContract('FakeAgentTools', () => {
  const tools = new FakeAgentTools();
  return Promise.resolve({
    tools,
    createTurn: (options = {}) => Promise.resolve(agentTurn(options)),
    createConfirmingTurn: () => {
      tools.answerNext({ ending: { kind: 'confirm', cart: cart({ shownSummary: 'read' }) } });
      return Promise.resolve(agentTurn({ messages: ['Sí, confirmo'] }));
    },
    callsToSummary: () => {
      tools.answerNext({
        changes: { cart: cart({ newSummary: 'new' }) },
        summary: '*Total: $13.000*',
      });
      return [toolCall('resumen_pedido')];
    },
    callToChange: () => {
      tools.answerNext({ changes: { cart: cart({}) }, summary: null });
      return toolCall('modificar_carrito', { change: { action: 'clear' } });
    },
    close: () => Promise.resolve(),
  });
});

describe('FakeAgentTools', () => {
  it('answers what the test prepares only to the calls that are valid', async () => {
    const tools = new FakeAgentTools();
    const session = await tools.open(agentTurn());
    tools.answerNext({ content: '{"products":[]}' });

    expect(await session.run(toolCall('inventada'))).toMatchObject({ ok: false });
    expect(await session.run(toolCall('ver_menu', { category: null }))).toEqual({
      ok: true,
      content: '{"products":[]}',
      ending: null,
    });
    expect(tools.calls.map(({ name }) => name)).toEqual(['inventada', 'ver_menu']);
  });
});
