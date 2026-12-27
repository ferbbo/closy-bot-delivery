import type { MenuSearch, Product } from './catalog.js';
import { searchWords } from './words.js';

/** The product with only what can be chosen, or undefined if it cannot be ordered. */
export function asOffered(product: Product): Product | undefined {
  const groups = product.modifierGroups.map((group) => ({
    ...group,
    modifiers: group.modifiers.filter(({ available }) => available),
  }));
  const complete = groups.every(({ modifiers, minChoices }) => modifiers.length >= minChoices);
  return product.available && complete
    ? { ...product, modifierGroups: groups.filter(({ modifiers }) => modifiers.length > 0) }
    : undefined;
}

interface Match {
  product: Product;
  words: string[];
  wordsInName: number;
}

/**
 * For each word of the query, the products that match the most of the query among those that have
 * that word. So «hamburguesa doble» does not bring every burger, and «hamburguesa con papas» brings
 * both. Sold out products compete too: if one was the best match, the customer must know it.
 */
export function searchProducts(products: Product[], query: string): MenuSearch {
  const wanted = [...searchWords(query)];
  const matches = products.map((product) => matchOf(product, wanted));
  const best = new Set(
    wanted.flatMap((word) => {
      const withWord = matches.filter(({ words }) => words.includes(word));
      const most = Math.max(...withWord.map(({ words }) => words.length));
      return withWord.filter(({ words }) => words.length === most);
    }),
  );
  const found = [...best]
    .sort(
      (one, other) =>
        other.words.length - one.words.length ||
        other.wordsInName - one.wordsInName ||
        matches.indexOf(one) - matches.indexOf(other),
    )
    .map(({ product }) => product);
  return {
    products: found.flatMap((product) => asOffered(product) ?? []),
    soldOut: found.filter((product) => !asOffered(product)).map(({ name }) => name),
  };
}

function matchOf(product: Product, wanted: string[]): Match {
  const { name, description, category } = product;
  const all = searchWords(`${name} ${description} ${category}`);
  const inName = searchWords(name);
  return {
    product,
    words: wanted.filter((word) => all.has(word)),
    wordsInName: wanted.filter((word) => inName.has(word)).length,
  };
}
