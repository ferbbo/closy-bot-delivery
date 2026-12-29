import { normalize } from '../../src/modules/catalog/words.js';

/** Words that were changed, lost or added, and how many were said. */
export interface WordErrors {
  errors: number;
  words: number;
}

/** The fewest changes between both texts. Capitals, accents and punctuation do not count. */
export function wordErrors(said: string, heard: string): WordErrors {
  const [expected, received] = [wordsOf(said), wordsOf(heard)];
  /** Changes to get from what was said so far to each beginning of what was heard. */
  let row = [0, ...received.map((_word, index) => index + 1)];
  for (const [index, word] of expected.entries()) {
    const next = [index + 1];
    received.forEach((other, position) => {
      const [replaced = 0, lost = 0, added = 0] = [
        row[position],
        row[position + 1],
        next[position],
      ];
      next.push(Math.min(replaced + (word === other ? 0 : 1), lost + 1, added + 1));
    });
    row = next;
  }
  return { errors: row.at(-1) ?? 0, words: expected.length };
}

function wordsOf(text: string): string[] {
  return normalize(text)
    .split(' ')
    .filter((word) => word !== '');
}
