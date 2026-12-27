import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { type AgentTurn, NO_CHANGES } from '../../../src/modules/agent/agent.js';
import type { AgentTools, ToolSession } from '../../../src/modules/agent/agent-tools.js';
import {
  ORDERING_TOOLS,
  TOOL_NAMES,
  type ToolName,
} from '../../../src/modules/agent/tool-arguments.js';
import type { ToolCall } from '../../../src/platform/ai/language-model.js';

export interface AgentToolsHarness {
  tools: AgentTools;
  /** The first turn of a new customer, in a restaurant with the example catalog. */
  createTurn: (options?: { acceptsOrders?: boolean }) => Promise<AgentTurn>;
  /** A later turn: the customer read the summary, and their message confirms it. */
  createConfirmingTurn: () => Promise<AgentTurn>;
  /** The ones that, in a new turn, put an order together and end with its summary. */
  callsToSummary: (turn: AgentTurn) => ToolCall[];
  /** One that changes the cart that the ones above leave. */
  callToChange: (turn: AgentTurn) => ToolCall;
  close: () => Promise<void>;
}

/** What nobody may ask of a tool (rules 2 and 10 of AGENTS.md). */
const FORBIDDEN = /price|total|discount|fee|status|paid|restaurant|customer/i;

/** Valid for its schema, although no dish or order has these identifiers. */
const VALID_ARGUMENTS: Record<ToolName, unknown> = {
  buscar_producto: { query: 'hamburguesa' },
  ver_menu: { category: null },
  consultar_negocio: {},
  modificar_carrito: {
    change: { action: 'add', productId: randomUUID(), quantity: 1, modifierIds: [], notes: '' },
  },
  fijar_entrega: { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' },
  fijar_pago: { paymentMethod: 'cash' },
  resumen_pedido: {},
  confirmar_pedido: {},
  modificar_pedido: { orderCode: null },
  estado_pedido: { orderCode: null },
  cancelar_pedido: { orderCode: null },
  pedir_humano: { reason: 'customer_request' },
};

export const toolCall = (name: string, args: unknown = {}): ToolCall => ({
  id: randomUUID(),
  name,
  arguments: args,
});

/** What every implementation of `AgentTools` must meet. */
export function describeAgentToolsContract(
  name: string,
  create: () => Promise<AgentToolsHarness>,
): void {
  describe(`contract of the tools of the agent: ${name}`, () => {
    let harness: AgentToolsHarness;
    let turn: AgentTurn;
    let session: ToolSession;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      turn = await harness.createTurn();
      session = await harness.tools.open(turn);
    });

    const runAll = async (calls: ToolCall[]) => {
      for (const call of calls) {
        expect(await session.run(call)).toMatchObject({ ok: true, ending: null });
      }
    };

    it('defines every tool, and the same whatever the turn is', async () => {
      const { definitions } = harness.tools;
      const before = JSON.stringify(definitions);
      await harness.tools.open(await harness.createTurn({ acceptsOrders: false }));

      expect(definitions.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
      expect(JSON.stringify(harness.tools.definitions)).toBe(before);
      for (const { description, parameters } of definitions) {
        expect(description).not.toBe('');
        expect(parameters).toMatchObject({ type: 'object' });
      }
    });

    it('admits no price, total, status, restaurant or customer', () => {
      for (const { parameters } of harness.tools.definitions) {
        expect(fieldsOf(parameters).filter((field) => FORBIDDEN.test(field))).toEqual([]);
      }
    });

    it('starts with the cart to read, and nothing prepared', () => {
      expect(() => JSON.parse(session.cart) as unknown).not.toThrow();
      expect(session.changes).toEqual(NO_CHANGES);
      expect(session.summary).toBeNull();
    });

    it.each([
      ['a tool that does not exist', 'aplicar_descuento', { percentage: 50 }],
      ['a name that every object has', 'toString', {}],
      ['a negative quantity', 'modificar_carrito', { change: { action: 'add', quantity: -1 } }],
      ['arguments that are not an object', 'buscar_producto', 'hamburguesa'],
      ['a reason that only the code gives', 'pedir_humano', { reason: 'system_failure' }],
    ])('answers the model, instead of failing, for %s', async (_name, tool, args) => {
      const outcome = await session.run(toolCall(tool, args));

      expect(outcome).toMatchObject({ ok: false, ending: null });
      expect(() => JSON.parse(outcome.content) as unknown).not.toThrow();
      expect(session.changes).toEqual(NO_CHANGES);
    });

    it('tells the model which argument is wrong', async () => {
      const { content } = await session.run(toolCall('fijar_pago', { paymentMethod: 'bitcoin' }));

      expect(content).toContain('paymentMethod');
    });

    it.each(['customer_request', 'sensitive_topic', 'out_of_coverage'])(
      'F-08 ends the turn when it asks for a person: %s',
      async (reason) => {
        expect(await session.run(toolCall('pedir_humano', { reason }))).toMatchObject({
          ok: true,
          ending: { kind: 'escalate', reason },
        });
      },
    );

    it('F-04 leaves the summary to read, and the cart that remembers it', async () => {
      await runAll(harness.callsToSummary(turn));

      expect(session.summary).toContain('Total');
      expect(session.changes.cart?.newSummary).toEqual(expect.any(String));
    });

    it('T-17 drops the summary if the cart changes after it', async () => {
      await runAll(harness.callsToSummary(turn));
      await runAll([harness.callToChange(turn)]);

      expect(session.summary).toBeNull();
      expect(session.changes.cart).not.toBeNull();
    });

    it('ends the turn with the cart that the customer confirmed, not as one to save', async () => {
      const confirming = await harness.tools.open(await harness.createConfirmingTurn());

      const { ok, ending } = await confirming.run(toolCall('confirmar_pedido'));

      expect(ok).toBe(true);
      expect(ending).toMatchObject({
        kind: 'confirm',
        cart: { shownSummary: expect.any(String) as unknown },
      });
      expect(confirming.changes.cart).toBeNull();
    });

    it('P-09 takes no orders with the restaurant closed', async () => {
      const closed = await harness.tools.open(await harness.createTurn({ acceptsOrders: false }));

      for (const tool of ORDERING_TOOLS) {
        expect(await closed.run(toolCall(tool, VALID_ARGUMENTS[tool]))).toMatchObject({
          ok: false,
          ending: null,
        });
      }
      expect(await closed.run(toolCall('consultar_negocio'))).toMatchObject({ ok: true });
      expect(closed.changes).toEqual(NO_CHANGES);
    });

    it('does not share what is prepared between two turns', async () => {
      await runAll(harness.callsToSummary(turn));

      const other = await harness.tools.open(await harness.createTurn());

      expect(other.changes).toEqual(NO_CHANGES);
      expect(other.summary).toBeNull();
    });
  });
}

/** The names of the arguments, at any depth. */
function fieldsOf(schema: unknown): string[] {
  if (typeof schema !== 'object' || schema === null) {
    return [];
  }
  return Object.entries(schema).flatMap(([key, value]) => [
    ...(key === 'properties' ? Object.keys(value as object) : []),
    ...fieldsOf(value),
  ]);
}
