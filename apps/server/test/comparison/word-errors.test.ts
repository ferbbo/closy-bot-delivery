import { describe, expect, it } from '@jest/globals';

import { wordErrors } from './word-errors.js';

describe('wordErrors', () => {
  it.each([
    ['the same', 'Dos papas, por favor', 'dos papas por favor', { errors: 0, words: 4 }],
    [
      'other accents and capitals',
      '¿Llevan a Usaquén?',
      'llevan a usaquen',
      { errors: 0, words: 3 },
    ],
    ['another word', 'dos papas', 'doce papas', { errors: 1, words: 2 }],
    ['a word that is missing', 'papas sin sal', 'papas sal', { errors: 1, words: 3 }],
    ['a word that nobody said', 'papas', 'unas papas', { errors: 1, words: 1 }],
    ['nothing', 'dos papas', '', { errors: 2, words: 2 }],
    ['more than what was said', 'hola', 'gracias por ver el video', { errors: 5, words: 1 }],
  ])('counts %s', (_name, said, heard, expected) => {
    expect(wordErrors(said, heard)).toEqual(expected);
  });
});
