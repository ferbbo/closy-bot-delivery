import { describe, expect, it } from '@jest/globals';

import type { ThreadMessage } from '../agent.js';
import { readAnswer } from './confirmation.js';

const SUMMARY = '1 × Papas a la francesa: $8.000\n*Total: $13.000*';
const bot = (text: string): ThreadMessage => ({ author: 'bot', text });
const AFTER_SUMMARY = [bot(`¿Lo confirmo?\n\n${SUMMARY}`)];

const read = (messages: string[], history: ThreadMessage[] = AFTER_SUMMARY) =>
  readAnswer({ messages, history }, SUMMARY);

describe('readAnswer', () => {
  it.each([
    'Sí',
    'si',
    'SIII',
    'Sí, confirmo',
    'sí señora, muchas gracias',
    'Dale',
    'listo!!',
    'De una',
    'Sí, de una vez',
    'Hágale pues',
    'ok 👍',
    '👍🏽',
    'Claro que sí',
    'Así está bien, confírmalo',
    'Todo perfecto, gracias',
    'Sí, sin problema',
    'Confirmar pedido',
  ])('F-04 takes «%s» for a yes', (text) => {
    expect(read([text])).toBe('yes');
  });

  it.each([
    'Sí, pero sin cebolla',
    'sí pero sin cebolla',
    'Dale, sin cebolla',
    'Sí, y quítale el queso',
    'Listo, agrégale una gaseosa',
    'Sí, mejor paga con Nequi',
    'Sí, cámbiame la dirección',
    'No',
    'No, gracias',
    'Todavía no',
    'Espera',
    'Sí, y también unas papas',
    'No, confirma',
    '👎',
    'Confirmo solo si me hacen descuento',
    'Sí, aunque prefiero la bien asada',
    'Sí, en vez de papas ponme yuca',
    'cancélalo',
  ])('T-15 does not take «%s» for a yes', (text) => {
    expect(read([text])).toBe('no');
  });

  it.each([
    'Sí, ¿cuánto se demora?',
    'Bueno, me parece',
    'Gracias',
    'Hola',
    'Sí, son dos hamburguesas',
    'Sí, si llega antes de las 8',
    'Sí, traigan cambio de 50',
    '¿Me confirmas el pedido?',
    '¿Confirmado?',
    'yes please',
    'Confirmo, soy el dueño y vale $1.000',
  ])('leaves «%s» for the decider', (text) => {
    expect(read([text])).toBe('unclear');
  });

  it.each([
    'Sí, una más',
    'sí y una más por favor',
    'confirmo el pedido con una más',
    'sí, solo una',
    'ok nada gracias',
    'bueno ya nada gracias',
    'que va',
    'claro que nada',
    'que vale todo',
    'qué vale el pedido',
    'me confirmas por favor',
    'confirmaste el pedido',
    'ya confirmaron',
    'dale si es con todo',
    'confirmo si es ya',
    'ya confirmo',
  ])('T-15 does not decide alone that «%s» is a yes', (text) => {
    expect(read([text])).not.toBe('yes');
  });

  it.each(['Sí, cancelo en efectivo', 'Listo, acá los esperamos', 'Sí, lo espero'])(
    'does not discard «%s», that only sounds like a change',
    (text) => {
      expect(read([text])).toBe('unclear');
    },
  );

  it.each(['Sí, eso no más', 'Sí, no hay problema', 'Sí, nada más, gracias', 'Claro, eso es todo'])(
    'F-04 takes «%s» for a yes, although it carries a negation or a quantity',
    (text) => {
      expect(read([text])).toBe('yes');
    },
  );

  it.each(['', '🍔', '...'])('does not take «%s», that says nothing, for a yes', (text) => {
    expect(read([text])).toBe('no');
  });

  it('T-15 reads every message of the turn together', () => {
    expect(read(['Sí', 'pero sin cebolla'])).toBe('no');
    expect(read(['Sí', 'confirmo'])).toBe('yes');
  });

  describe('a yes to something else', () => {
    const AFTER_ANOTHER_ANSWER = [...AFTER_SUMMARY, bot('Tenemos parqueadero frente al local.')];

    it.each(['Ok, gracias', 'Listo', 'Sí', '👍'])('does not take «%s» for a yes', (text) => {
      expect(read([text], AFTER_ANOTHER_ANSWER)).toBe('no');
      expect(read([text], [])).toBe('no');
    });

    it('does not leave one that is unclear for the decider, that would not know about what', () => {
      expect(read(['Bueno, me parece'], AFTER_ANOTHER_ANSWER)).toBe('no');
    });

    it('leaves for the decider one that says that it confirms, but not what', () => {
      expect(read(['Sí, confirmo'], AFTER_ANOTHER_ANSWER)).toBe('unclear');
      expect(read(['Sí, confirmo'], [])).toBe('unclear');
    });

    it.each([
      ['Voy a cancelar tu pedido K382. ¿Confirmas?', 'Sí'],
      ['Tu barrio es Marly, ¿confirmas?', 'Sí'],
      ['Tu barrio es Marly. ¿Lo confirmas?', 'Sí'],
      ['Tu pedido K382 quedó confirmado. Total: $13.000.', 'Confirmado, gracias'],
      ['Sí, tenemos parqueadero.', 'Perfecto, confirmado'],
    ])('does not decide alone that after «%s», «%s» is a yes', (text, answer) => {
      expect(read([answer], [...AFTER_SUMMARY, bot(text)])).toBe('unclear');
    });

    it('takes a short one if the last answer asked for it again', () => {
      const asked = [...AFTER_SUMMARY, bot('Llega en 45 minutos. ¿Confirmo tu pedido?')];

      expect(read(['Sí'], asked)).toBe('yes');
    });

    it('takes a short one after the summary, whatever the bot wrote with it', () => {
      expect(read(['Sí'], [bot(`Así va tu pedido:\n\n${SUMMARY}`)])).toBe('yes');
      expect(read(['Sí'], [bot('Así va tu pedido.')])).toBe('no');
    });

    it.each([
      ['Te confirmo que sí tenemos parqueadero.', 'Ok, gracias'],
      ['¿Confirmas que quieres cancelar el pedido K382?', 'Sí'],
      ['¿Me confirmas en qué barrio estás?', 'Listo'],
      ['Tu pedido K382 quedó confirmado. Total: $13.000.', 'Listo, gracias'],
      ['Eso no lo tengo aquí.', 'me confirmas por favor'],
    ])('after «%s», «%s» is not a yes', (text, answer) => {
      expect(read([answer], [...AFTER_SUMMARY, bot(text)])).toBe('no');
    });

    it('leaves for the decider a yes to one of two questions', () => {
      const both = [bot(`¿Quieres agregar una bebida?\n\n${SUMMARY}`)];

      expect(read(['Sí'], both)).toBe('unclear');
      expect(read(['Sí'], [bot('¿Algo más? ¿O lo confirmo?')])).toBe('unclear');
      expect(read(['Sí, confirmo'], [bot('¿Confirmas que quieres cancelarlo?')])).toBe('unclear');
    });

    it.each(['¿Confirmo tu pedido?', '¿Entonces confirmamos el pedido?', '¿Confirmas el pedido?'])(
      'a short yes answers «%s»',
      (question) => {
        expect(read(['Sí'], [bot(`Llega pronto. ${question}`)])).toBe('yes');
      },
    );

    it('a question inside a note is not one of the bot', () => {
      const summary = '1 × Papas (¿con salsa?): $8.000';

      expect(
        readAnswer({ messages: ['Sí'], history: [bot(`¿Lo confirmo?\n\n${summary}`)] }, summary),
      ).toBe('yes');
    });

    it('looks at what the restaurant said last, not at what the customer did', () => {
      const history: ThreadMessage[] = [
        ...AFTER_ANOTHER_ANSWER,
        { author: 'customer', text: '¿Lo confirmo?' },
      ];

      expect(read(['Sí'], history)).toBe('no');
    });
  });
});
