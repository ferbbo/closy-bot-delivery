import { describe, expect, it } from '@jest/globals';

import { ungroundedIn } from './grounding.js';

/** What the tools of a turn said, as they write it. */
const SOURCES = [
  JSON.stringify({
    items: [
      {
        id: '3f2a81d4-9999-4000-8000-1234567890ab',
        name: 'Gaseosa 1.5 L',
        price: 8000,
        sizes: [100, 200, 300],
      },
    ],
    total: 28000,
    code: 'K382',
  }),
  JSON.stringify({
    opens: '11:00',
    closes: '22:30',
    zones: [{ name: 'Cabecera', fee: 4500, minutes: 45 }],
    nequi: '3000000001',
    account: '123-456789-01',
    privacy: 'https://example.com/Privacidad',
    menu: 'Míralo en www.carta.example.co/hoy.',
    faq: 'Los martes hay 15% en jugos. La reserva dura dos horas.',
    address: 'Cra 27 # 45-12',
  }),
  'Domicilio a Calle 1: $5.000\n*Total: $33.000*',
];

describe('ungroundedIn', () => {
  it.each([
    '¡Hola! ¿Qué te provoca hoy?',
    'La gaseosa 1.5 L vale $8.000',
    'Son 28.000 pesos',
    'Son $28,000 en total',
    'Te sale en 28 mil',
    'Te sale en 28k',
    'El domicilio a Cabecera vale $4500 y tarda 45 minutos',
    'Tu pedido K382 va para la Cra 27 # 45-12',
    'El total es $33.000',
    'Paga al Nequi 3000000001',
    'Paga al Nequi 300 000 0001',
    'Paga al Nequi 300-000-0001',
    'La cuenta es 123 456789 01',
    'Abrimos a las 11:00 y cerramos a las 22:30',
    'Abrimos a las 11 y cerramos a las 10:30 p. m.',
    'Abrimos a las 11 de la mañana, hasta las 10:30 de la noche',
    'Abrimos a las 11 todos los días',
    'Los martes hay 15 % en jugos',
    'Los martes hay 15 por ciento en jugos',
    'La reserva dura dos horas',
    'Aquí está: https://example.com/privacidad.',
    'Está en [la página](https://example.com/Privacidad)',
    'Mírala en carta.example.co/hoy',
    'Hay dos opciones, una con queso y otra sin queso. Mil gracias',
    'Hay varias:\n1. Papas\n2) Jugo\n*3.* Gaseosa',
    '1️⃣ Papas\n2️⃣ Jugo',
    'Hay de 100, 200 y 300',
  ])('accepts what a tool said: %s', (text) => {
    expect(ungroundedIn(text, SOURCES)).toEqual([]);
  });

  it.each([
    ['El total es $40.000', ['40.000']],
    ['El total es $40', ['40']],
    ['Te lo dejo en 20 mil', ['20 mil']],
    ['Te lo dejo en 20k', ['20k']],
    ['Te lo dejo en 20 lucas', ['20 lucas']],
    ['Vale 1 millón', ['1 millón']],
    ['Llega en 20 minutos', ['20']],
    ['Te lo dejo en veinte mil', ['veinte mil']],
    ['Te lo dejo en treinta y cinco mil pesos', ['treinta y cinco mil pesos']],
    ['Llega en media hora', ['media hora']],
    ['Llega en veinte minutos', ['veinte minutos']],
    ['Hoy tienes el diez por ciento', ['diez por ciento']],
    ['Cerramos a las ocho de la noche', ['ocho de la noche']],
    ['Hoy hay dos por uno', ['dos por uno']],
    ['Tienes 28% de descuento', ['28%']],
    ['Paga al Nequi 311 222 3344', ['311 222 3344']],
    ['Paga al Nequi 300 000 0002', ['300 000 0002']],
    ['Abrimos a las 9:00', ['9:00']],
    ['Cerramos a las 10:30 a. m.', ['10:30 a. m.']],
    ['Cerramos a las 9 p. m.', ['9 p. m.']],
    ['Abrimos a las 9 todos los días', ['a las 9']],
    ['Mira https://otra.example/promo', ['https://otra.example/promo']],
    ['Mira https://example.com/privacidad/pago', ['https://example.com/privacidad/pago']],
    ['Escríbeme a wa.me/abc', ['wa.me/abc']],
    ['Paga en pagos-seguros.com ya', ['pagos-seguros.com']],
    ['Vale $２０.０００', ['20.000']],
    ['Vale $2\u200b0.000', ['20.000']],
    ['Vale ٢٠ pesos', ['٢٠']],
    ['Hay varias:\n1. Papas\n7. Jugo', ['7']],
  ])('finds what no tool said: %s', (text, expected) => {
    expect(ungroundedIn(text, SOURCES)).toEqual(expected);
  });

  it.each([
    ['12:30', 'Abrimos a las 12:30 p. m.', 'Abrimos a las 12:30 a. m.'],
    ['12:30', 'Abrimos a las 12:30', 'Abrimos a las 0:30'],
    ['00:00', 'Cerramos a las 12 de la noche', 'Cerramos a las 12 del mediodía'],
    ['00:00', 'Cerramos a las 12.', 'Cerramos a la 1.'],
    ['01:00', 'Cerramos a la 1 de la mañana', 'Cerramos a la 1 de la tarde'],
    ['18:30', 'Abrimos a las 6:30 de la tarde', 'Abrimos a las 6:30 de la mañana'],
    ['6:30 p. m.', 'Abrimos a las 18:30', 'Abrimos a las 6:30 a. m.'],
  ])('reads the time in any clock: %s', (source, right, wrong) => {
    const sources = [JSON.stringify({ at: source })];

    expect(ungroundedIn(right, sources)).toEqual([]);
    expect(ungroundedIn(wrong, sources)).toHaveLength(1);
  });

  it('T-12 does not take an identifier for a figure', () => {
    expect(ungroundedIn('Vale $4.000', SOURCES)).toEqual(['4.000']);
    expect(ungroundedIn('Es 3f2a81d4-9999-4000-8000-1234567890ab', SOURCES)).toHaveLength(1);
  });

  it('does not join two numbers that come apart', () => {
    expect(ungroundedIn('Vale $4.512', SOURCES)).toEqual(['4.512']);
    expect(ungroundedIn('Vale $100.200', SOURCES)).toEqual(['100.200']);
  });

  it('says each one once', () => {
    expect(ungroundedIn('Son $40.000. Repito: $40.000 y $50.000', SOURCES)).toEqual([
      '40.000',
      '50.000',
    ]);
  });

  it('accepts no figure without sources', () => {
    expect(ungroundedIn('Vale $8.000', [])).toEqual(['8.000']);
  });

  it('reads the longest answer quickly, whatever it carries', () => {
    const startedAt = performance.now();
    for (const piece of ['a', 'a.', '1', '1.', '1 ', 'dos ', 'www.', '-1', '\n1. ']) {
      ungroundedIn(piece.repeat(4_096), SOURCES);
    }
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });
});
