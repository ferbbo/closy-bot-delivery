import { describe, expect, it } from '@jest/globals';

import { MESSAGE_TEXT_LIMIT } from '../../platform/config/limits.js';
import { closedText, joinText } from './turn-texts.js';

const CLOSED = 'En este momento estamos cerrados y no estamos tomando pedidos.';

describe('closedText', () => {
  // Sunday the 27th at 11:30 p. m. in Bogota, which is already Monday in UTC.
  const now = new Date('2026-12-28T04:30:00Z');

  it.each([
    ['2026-12-28T04:45:00Z', 'hoy a las 11:45 p. m.'],
    ['2026-12-28T05:00:00Z', 'mañana a las 12:00 a. m.'],
    ['2026-12-28T18:05:00Z', 'mañana a la 1:05 p. m.'],
    ['2026-12-29T17:00:00Z', 'el martes a las 12:00 p. m.'],
    ['2026-12-30T16:00:00Z', 'el miércoles a las 11:00 a. m.'],
    // The same day of the next week.
    ['2027-01-04T04:00:00Z', 'el domingo a las 11:00 p. m.'],
  ])('says when it opens in the time of the restaurant: %s', (opensAt, text) => {
    expect(closedText(new Date(opensAt), now)).toBe(`${CLOSED} Abrimos ${text}`);
  });

  it('does not invent an hour if no window says it', () => {
    expect(closedText(null, now)).toBe(`${CLOSED} Escríbenos más tarde.`);
  });
});

describe('joinText', () => {
  it('puts the others before the text, in their order', () => {
    expect(joinText('respuesta', ['aviso', 'acuse'])).toBe('aviso\n\nacuse\n\nrespuesta');
    expect(joinText('', ['aviso', 'acuse'])).toBe('aviso\n\nacuse');
    expect(joinText('respuesta', [])).toBe('respuesta');
  });

  it('leaves out what does not fit in a message, never the text', () => {
    const almost = 'x'.repeat(MESSAGE_TEXT_LIMIT - 7);

    expect(joinText(almost, ['acuse'])).toBe(`acuse\n\n${almost}`);
    expect(joinText(`${almost}x`, ['acuse'])).toBe(`${almost}x`);
    expect(joinText(almost, ['aviso', 'acuse'])).toBe(`acuse\n\n${almost}`);
  });
});
