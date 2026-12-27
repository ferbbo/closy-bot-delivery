import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { ORDERING_TOOLS, parseToolCall, toolParameters } from './tool-arguments.js';

const add = { action: 'add', productId: randomUUID(), quantity: 2 };

describe('parseToolCall', () => {
  it('drops a price that the model invents, and completes what it may leave out', () => {
    const parsed = parseToolCall({
      name: 'modificar_carrito',
      arguments: { change: { ...add, price: 1_000 }, total: 1_000, restaurantId: randomUUID() },
    });

    expect(parsed).toEqual({
      ok: true,
      call: {
        name: 'modificar_carrito',
        arguments: { change: { ...add, modifierIds: [], notes: '' } },
      },
    });
  });

  it('says which arguments are wrong, without repeating what the customer wrote', () => {
    const parsed = parseToolCall({
      name: 'modificar_carrito',
      arguments: { change: { ...add, productId: 'la de siempre', quantity: 0 } },
    });

    expect(parsed).toEqual({
      ok: false,
      problem: 'invalid_arguments',
      fields: ['change.productId', 'change.quantity'],
    });
  });

  it('names no argument when the model did not give an object', () => {
    expect(parseToolCall({ name: 'buscar_producto', arguments: 'hamburguesa' })).toEqual({
      ok: false,
      problem: 'invalid_arguments',
      fields: [],
    });
  });

  it.each(['inventada', 'constructor', '__proto__', ''])('does not know the tool "%s"', (name) => {
    expect(parseToolCall({ name, arguments: {} })).toEqual({ ok: false, problem: 'unknown_tool' });
  });
});

describe('toolParameters', () => {
  it('asks only for what has no default value', () => {
    expect(toolParameters('fijar_pago')).toEqual({
      type: 'object',
      properties: { paymentMethod: { type: 'string', enum: ['cash', 'nequi', 'transfer'] } },
      required: ['paymentMethod'],
    });
    expect(JSON.stringify(toolParameters('modificar_carrito'))).toContain(
      '"required":["action","productId","quantity"]',
    );
  });
});

describe('ORDERING_TOOLS', () => {
  it.each(['cancelar_pedido', 'estado_pedido', 'consultar_negocio', 'pedir_humano'] as const)(
    'a closed restaurant still does %s',
    (name) => {
      expect(ORDERING_TOOLS.has(name)).toBe(false);
    },
  );
});
