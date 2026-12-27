import { describe, expect, it } from '@jest/globals';

import type { DeliveryZone } from './catalog.js';
import { quoteDelivery } from './delivery-coverage.js';

const zone = (name: string, neighborhoods: string[], fee: number): DeliveryZone => ({
  id: name,
  name,
  neighborhoods,
  fee,
});

const cabecera = zone('Cabecera', ['Cabecera del Llano', 'Sotomayor'], 4_000);
const canaveral = zone('Cañaveral', [], 6_000);
const sanAlonso = zone('San Alonso', ['Sanalonso'], 3_000);
const zones = [cabecera, canaveral, sanAlonso];

const byNeighborhood = (neighborhood: string) =>
  quoteDelivery(zones, { address: 'Calle 45 # 30-12', neighborhood });

const byAddress = (address: string) => quoteDelivery(zones, { address, neighborhood: null });

describe('quoteDelivery', () => {
  it.each([
    ['CABECERA', cabecera],
    ['barrio Cabecera', cabecera],
    ['cabecera del llano', cabecera],
    ['Canaveral', canaveral],
    ['CAÑAVERAL, Floridablanca', canaveral],
    ['San-Alonso', sanAlonso],
    ['sanalonso', sanAlonso],
  ])('covers the neighborhood «%s»', (neighborhood, expected) => {
    expect(byNeighborhood(neighborhood)).toEqual({ outcome: 'covered', zone: expected });
  });

  it.each(['Cabeceras', 'Alonso', 'Girón', 'Llano'])(
    'T-14 does not cover «%s», which only looks like one',
    (neighborhood) => {
      expect(byNeighborhood(neighborhood)).toEqual({ outcome: 'out_of_coverage' });
    },
  );

  it('covers an address with two names of the same zone', () => {
    expect(byAddress('Calle 45 # 30-12, Sotomayor, Cabecera')).toEqual({
      outcome: 'covered',
      zone: cabecera,
    });
  });

  it('believes the neighborhood and not the address', () => {
    const address = { address: 'Avenida Cañaveral # 1-2', neighborhood: 'San Alonso' };

    expect(quoteDelivery(zones, address)).toEqual({ outcome: 'covered', zone: sanAlonso });
  });

  it.each(['', '   ', '-'])(
    'an empty neighborhood («%s») is as if they had not said it',
    (none) => {
      expect(byNeighborhood(none)).toEqual({ outcome: 'needs_neighborhood' });
      expect(quoteDelivery(zones, { address: 'Cra 33, Sotomayor', neighborhood: none })).toEqual({
        outcome: 'covered',
        zone: cabecera,
      });
    },
  );

  it('asks for the neighborhood when it names two zones', () => {
    expect(byNeighborhood('entre Sotomayor y San Alonso')).toEqual({
      outcome: 'needs_neighborhood',
    });
  });

  it('T-14 covers nothing without zones', () => {
    expect(quoteDelivery([], { address: 'Calle 1', neighborhood: 'Cabecera' })).toEqual({
      outcome: 'out_of_coverage',
    });
  });
});
