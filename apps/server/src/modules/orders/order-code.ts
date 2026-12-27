import { randomInt } from 'node:crypto';

/** Letters whose names are not mistaken for each other when said aloud in Spanish. */
const LETTERS = 'FHKLMRX';

/** With three digits for the first two attempts, and one more digit after every two. */
export const ORDER_CODE_ATTEMPTS = 8;

/**
 * A letter and a number: `K382`. It is random, so it does not tell a customer how many orders the
 * restaurant takes. When the short ones run out, the attempts that fail lead to longer ones (D-90).
 */
export function newOrderCode(attempt: number): string {
  const smallest = 10 ** (2 + Math.floor(attempt / 2));
  return `${LETTERS.charAt(randomInt(LETTERS.length))}${randomInt(smallest, smallest * 10).toString()}`;
}
