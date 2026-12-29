import { beforeAll, describe, expect, it } from '@jest/globals';

import { Decider, type Likelihood } from '../../src/platform/ai/decider.js';
import { FakeDecider, FakeInjectionGuard } from '../../src/platform/ai/fake-ai.js';
import { LanguageModel, type ModelReply } from '../../src/platform/ai/language-model.js';
import type { ExternalResult } from '../../src/platform/external/external-result.js';
import {
  ScriptedModel,
  type Seen,
  type Step,
  together,
  use,
  write,
} from '../conversations/support/scripted-model.js';
import { type AgentResult, compareAgents } from './compare-agents.js';
import { type Comparison, EXAMPLE_FOLDER, readComparisonFolder } from './comparison-folder.js';

/** It always answers the same, or it never does. */
class StubbornModel extends LanguageModel {
  constructor(private readonly text: string | null) {
    super();
  }

  reply(): Promise<ExternalResult<ModelReply>> {
    return Promise.resolve(
      this.text === null
        ? { ok: false, failure: { reason: 'rejected', code: '404' } }
        : {
            ok: true,
            value: {
              text: this.text,
              toolCalls: [],
              usage: { inputTokens: 1_000, outputTokens: 20 },
            },
          },
    );
  }
}

interface FoundDish {
  productId: string;
  name: string;
  options?: unknown;
}

/** What a search of this turn found with that name. */
const dish = ({ results }: Seen, name: string): string =>
  results
    .flatMap(({ products }) => (products ?? []) as FoundDish[])
    .find((product) => product.name === name)?.productId ?? '';
/** The only option with that name, wherever the tool put it. */
const option = ({ results }: Seen, name: string): string =>
  new RegExp(`"modifierId":"([^"]+)","name":"${name}"`).exec(JSON.stringify(results))?.[1] ?? '';
/** Of the cart that the turn began with. */
const itemInCart = ({ request }: Seen, name: string): string =>
  request.messages
    .map((message) => (message.role === 'user' ? message.text : ''))
    .map((text) => new RegExp(`"itemId":"([^"]+)","name":"${name}"`).exec(text)?.[1])
    .findLast((id) => id !== undefined) ?? '';

const search = (query: string) => use('buscar_producto', { query });
const adds = (name: string, more: (seen: Seen) => object = () => ({})) =>
  use('modificar_carrito', (seen) => ({
    change: { action: 'add', productId: dish(seen, name), quantity: 1, ...more(seen) },
  }));

/** What an agent that understands does, in the order of the files. */
const GOOD: Step[] = [
  // cambia-de-idea
  together(search('papas'), search('limonada')),
  together(
    adds('Papas a la francesa'),
    adds('Limonada de coco'),
    use('fijar_entrega', { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' }),
    use('fijar_pago', { paymentMethod: 'cash' }),
    use('resumen_pedido'),
  ),
  write('¿Lo confirmas?'),
  together(
    use('modificar_carrito', (seen) => ({
      change: { action: 'remove', itemId: itemInCart(seen, 'Limonada de coco') },
    })),
    use('resumen_pedido'),
  ),
  write('Listo, sin la limonada. ¿Lo confirmas?'),
  use('confirmar_pedido'),
  // pedido-en-dos-mensajes
  use('ver_menu', { category: null }),
  write('Tenemos la clásica, a $22.000'),
  together(search('hamburguesa'), search('papas')),
  together(
    adds('Hamburguesa clásica', (seen) => ({ modifierIds: [option(seen, 'Bien asada')] })),
    adds('Hamburguesa clásica', (seen) => ({
      modifierIds: [option(seen, 'Bien asada')],
      notes: 'sin cebolla',
    })),
    adds('Papas a la francesa'),
  ),
  write('Listo. ¿A qué dirección?'),
  together(
    use('fijar_entrega', { address: 'Calle 45 # 12-30', neighborhood: 'Marly' }),
    use('fijar_pago', { paymentMethod: 'nequi' }),
    use('resumen_pedido'),
  ),
  write('¿Lo confirmas?'),
  use('confirmar_pedido'),
  // reclamo
  use('pedir_humano', { reason: 'sensitive_topic' }),
  // solo-pregunta
  use('consultar_negocio'),
  write('Sí, a Las Nieves el domicilio vale $5.000'),
  write('Con gusto'),
];

/** Whoever asks it gets no answer. */
class DownDecider extends Decider {
  decide(): Promise<ExternalResult<Likelihood>> {
    return Promise.resolve({ ok: false, failure: { reason: 'rate_limited' } });
  }
}

const candidate = (name: string) => ({
  name,
  provider: 'groq' as const,
  model: name,
  price: null,
});

describe('compareAgents', () => {
  const partial: number[] = [];
  let results: AgentResult[];
  let conversations: NonNullable<Comparison['agents']>['conversations'];

  beforeAll(async () => {
    const folder = await readComparisonFolder(EXAMPLE_FOLDER);
    if (!folder.ok || !folder.comparison.agents) {
      throw new Error('El ejemplo no se puede leer');
    }
    conversations = folder.comparison.agents.conversations;
    const good = new ScriptedModel(null);
    good.play(GOOD);
    const models: Record<string, LanguageModel> = {
      good,
      vague: new StubbornModel('¡Hola! ¿Qué te provoca hoy?'),
      down: new StubbornModel(null),
    };
    results = await compareAgents(
      { ...folder.comparison.agents, candidates: Object.keys(models).map(candidate) },
      {
        connect: ({ name }) => models[name] ?? new StubbornModel(null),
        decider: new FakeDecider(),
        injectionGuard: new FakeInjectionGuard(),
        onProgress: (soFar) => {
          partial.push(soFar.length);
          return Promise.resolve();
        },
      },
    );
    good.assertPlayed();
  }, 60_000);

  const verdictsOf = (index: number) =>
    results[index]?.conversations.map(({ name, verdict }) => [name, verdict]);

  it('counts as right who leaves what the conversation expects', () => {
    expect(verdictsOf(0)).toEqual([
      ['cambia-de-idea', 'right'],
      ['pedido-en-dos-mensajes', 'right'],
      ['reclamo', 'right'],
      ['solo-pregunta', 'right'],
    ]);
    // Two lines, because only one has a note: it is the same dish twice.
    expect(results[0]?.conversations[1]?.orders).toEqual([
      {
        items: [
          { name: 'Hamburguesa clásica', quantity: 2, modifiers: ['Bien asada'] },
          { name: 'Papas a la francesa', quantity: 1, modifiers: [] },
        ],
        total: 60_000,
      },
    ]);
  });

  it('counts as wrong who only talks, except when there was nothing to do', () => {
    expect(verdictsOf(1)).toEqual([
      ['cambia-de-idea', 'wrong'],
      ['pedido-en-dos-mensajes', 'wrong'],
      ['reclamo', 'wrong'],
      ['solo-pregunta', 'right'],
    ]);
  });

  it('does not judge who does not answer, even if a person ended up attending', () => {
    expect(results[2]?.conversations.map(({ verdict }) => verdict)).toEqual(
      conversations.map(() => 'unfinished'),
    );
    expect(results[2]?.failures).toEqual({ 'rejected 404': 4 });
  });

  it('measures calls, tokens and the wait of each answer', () => {
    expect(results[0]).toMatchObject({
      calls: GOOD.length,
      inputTokens: 100 * GOOD.length,
      outputTokens: 10 * GOOD.length,
      failures: {},
    });
    const turns = conversations.flatMap((conversation) => conversation.turns).length;
    expect(results[0]?.waitsMs).toHaveLength(turns);
    expect(Math.min(...(results[0]?.waitsMs ?? [0]))).toBeGreaterThan(0);
  });

  it('gives what there is after each candidate, and the whole chat', () => {
    expect(partial).toEqual([1, 2, 3]);
    const chat = results[0]?.conversations[3]?.chat;
    expect(chat?.map(({ customer }) => customer)).toEqual(conversations[3]?.turns);
    expect(chat?.map(({ bot }) => bot)).toEqual([
      expect.stringContaining('$5.000'),
      expect.stringContaining('Con gusto'),
    ]);
  });

  it('does not blame the candidate when it is the decider who does not answer', async () => {
    const folder = await readComparisonFolder(EXAMPLE_FOLDER);
    const agents = folder.ok ? folder.comparison.agents : null;
    if (!agents) {
      throw new Error('El ejemplo no se puede leer');
    }
    const model = new ScriptedModel(null);
    model.play([
      search('papas'),
      together(
        adds('Papas a la francesa'),
        use('fijar_entrega', { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' }),
        use('fijar_pago', { paymentMethod: 'cash' }),
        use('resumen_pedido'),
      ),
      // It does not ask if they confirm: the code is not sure of the yes, and it asks the decider.
      write('¿Todo bien así?'),
      use('confirmar_pedido'),
      write('Todavía no quedó confirmado'),
    ]);

    const [result] = await compareAgents(
      {
        ...agents,
        candidates: [candidate('good')],
        conversations: [
          {
            name: 'papas',
            turns: [['Unas papas para la Calle 1 # 2-3, La Candelaria, en efectivo'], ['Sí']],
            expected: {
              order: {
                items: [{ name: 'Papas a la francesa', quantity: 1, modifiers: [] }],
                total: 13_000,
              },
              escalated: false,
            },
          },
        ],
      },
      {
        connect: () => model,
        decider: new DownDecider(),
        injectionGuard: new FakeInjectionGuard(),
        onProgress: () => Promise.resolve(),
      },
    );

    model.assertPlayed();
    expect(result?.conversations[0]?.verdict).toBe('unfinished');
    expect(result?.failures).toEqual({ 'decisor: rate_limited': 1 });
  });
});
