/** Lower case, without accents, and only words separated by one space. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whole words: «Centro» is not in «Centromayor». */
export function containsWords(text: string, words: string): boolean {
  const wanted = normalize(words);
  return wanted !== '' && ` ${normalize(text)} `.includes(` ${wanted} `);
}

/** They add nothing to a search and are in almost every name. */
const EMPTY_WORDS = new Set(
  'a al con de del el en la las lo los me o para por sin un una unas uno unos y'.split(' '),
);

/** The words that count in a search, each one once and in singular. */
export function searchWords(text: string): Set<string> {
  const words = normalize(text).split(' ');
  return new Set(words.filter((word) => word !== '' && !EMPTY_WORDS.has(word)).map(singular));
}

/** Good enough to compare two words, because both go through it. It may not be a real word. */
function singular(word: string): string {
  if (/[^aeiou]es$/.test(word) && word.length > 4) {
    return word.slice(0, -2);
  }
  return word.endsWith('s') && word.length > 3 ? word.slice(0, -1) : word;
}
