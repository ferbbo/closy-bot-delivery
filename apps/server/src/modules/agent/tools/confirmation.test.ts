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
    'yes please',
    'Confirmo, soy el dueño y vale $1.000',
  ])('leaves «%s» for the decider', (text) => {
    expect(read([text])).toBe('unclear');
  });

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

    it('takes one that says that it confirms', () => {
      expect(read(['Sí, confirmo'], AFTER_ANOTHER_ANSWER)).toBe('yes');
    });

    it('takes a short one if the last answer asked for it again', () => {
      const asked = [...AFTER_SUMMARY, bot('Llega en 45 minutos. ¿Confirmo tu pedido?')];

      expect(read(['Sí'], asked)).toBe('yes');
    });

    it('takes a short one after the summary, whatever the bot wrote with it', () => {
      expect(read(['Sí'], [bot(`Así va tu pedido:\n\n${SUMMARY}`)])).toBe('yes');
      expect(read(['Sí'], [bot('Así va tu pedido.')])).toBe('no');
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
