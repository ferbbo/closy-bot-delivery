import type { DeliveryAddress, DeliveryQuote, DeliveryZone } from './catalog.js';
import { containsWords, normalize } from './words.js';

/** The rules are those of `Catalog.quoteDelivery`. The zones it receives are the active ones. */
export function quoteDelivery(
  zones: DeliveryZone[],
  { address, neighborhood }: DeliveryAddress,
): DeliveryQuote {
  // One with nothing written is not a neighborhood that we do not cover.
  const said = neighborhood !== null && normalize(neighborhood) !== '' ? neighborhood : null;
  const named = zones.flatMap((zone) =>
    [zone.name, ...zone.neighborhoods]
      .filter((name) => containsWords(said ?? address, name))
      .map((name) => ({ zone, name })),
  );
  const matches = new Set(
    named
      .filter(({ name }) => !named.some((other) => isPartOf(name, other.name)))
      .map(({ zone }) => zone),
  );
  const [zone] = matches;
  if (zone && matches.size === 1) {
    return { outcome: 'covered', zone };
  }
  return { outcome: !zone && said !== null ? 'out_of_coverage' : 'needs_neighborhood' };
}

/** «Chapinero» is part of «Chapinero Alto»: whoever says the second does not mean the first. */
function isPartOf(name: string, other: string): boolean {
  return normalize(name) !== normalize(other) && containsWords(other, name);
}
