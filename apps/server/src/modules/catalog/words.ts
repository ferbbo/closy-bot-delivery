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

/** The words that count in a search, each one once and without its plural. */
export function searchWords(text: string): Set<string> {
  const words = normalize(text).split(' ');
  return new Set(words.filter((word) => word !== '' && !EMPTY_WORDS.has(word)).map(rootOf));
}

/**
 * The part that a word shares with its plural: «postre» and «postres», «jamón» and «jamones»,
 * «arroz» and «arroces». It may not be a real word; it is only for comparing.
 */
function rootOf(word: string): string {
  const singular = word.length > 3 ? word.replace(/s$/, '') : word;
  return singular.length > 3 ? singular.replace(/e$/, '').replace(/z$/, 'c') : singular;
}
