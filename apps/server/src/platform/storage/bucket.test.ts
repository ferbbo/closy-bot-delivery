import { beforeEach, describe, expect, it } from '@jest/globals';

import { FakeBucket } from './fake-bucket.js';

const RESTAURANT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER_RESTAURANT = '6ba7b810-9dad-41d1-80b4-00c04fd430c8';
const KEY = `restaurantes/${RESTAURANT}/nota.ogg`;

describe('Bucket', () => {
  let bucket: FakeBucket;

  const save = (name: string) =>
    bucket.save({
      restaurantId: RESTAURANT,
      name,
      content: new Uint8Array([1]),
      contentType: 'audio/ogg',
      timeoutMs: 1_000,
    });

  beforeEach(() => {
    bucket = new FakeBucket();
  });

  it('keeps each file in the folder of its restaurant', async () => {
    expect(await save('nota.ogg')).toEqual({ ok: true, value: { key: KEY } });
    expect(bucket.files.get(KEY)).toEqual({
      content: new Uint8Array([1]),
      contentType: 'audio/ogg',
    });
  });

  it('keeps nothing when it fails', async () => {
    bucket.puts.failNext({ reason: 'unavailable' });

    expect(await save('nota.ogg')).toEqual({ ok: false, failure: { reason: 'unavailable' } });
    expect(bucket.files.size).toBe(0);
  });

  it.each(['../nota.ogg', 'otro/nota.ogg', '', '..', 'nota ogg'])(
    'does not accept the name "%s"',
    async (name) => {
      await expect(save(name)).rejects.toThrow('Nombre de archivo inválido');
      expect(bucket.puts.requests).toHaveLength(0);
    },
  );

  it.each(['', '..', `x/../${OTHER_RESTAURANT}`])(
    'neither saves nor links without a valid restaurant ("%s")',
    async (restaurantId) => {
      const file = { name: 'a.ogg', content: new Uint8Array(), contentType: 'audio/ogg' };
      const key = `restaurantes/${restaurantId}/a.ogg`;

      await expect(bucket.save({ ...file, restaurantId, timeoutMs: 1_000 })).rejects.toThrow(
        'Falta el restaurante',
      );
      await expect(bucket.signedUrl({ restaurantId, key, expiresInSeconds: 60 })).rejects.toThrow(
        'Falta el restaurante',
      );
    },
  );

  it('links to a file of the restaurant that asks', async () => {
    const url = await bucket.signedUrl({
      restaurantId: RESTAURANT,
      key: KEY,
      expiresInSeconds: 60,
    });

    expect(url).toContain(KEY);
  });

  it.each([
    ['another restaurant', `restaurantes/${OTHER_RESTAURANT}/nota.ogg`],
    [
      'another restaurant, by going up',
      `restaurantes/${RESTAURANT}/../${OTHER_RESTAURANT}/nota.ogg`,
    ],
    ['no restaurant', 'nota.ogg'],
    ['a whole folder', `restaurantes/${RESTAURANT}/`],
  ])('does not link to a file of %s', async (_name, key) => {
    expect(
      await bucket.signedUrl({ restaurantId: RESTAURANT, key, expiresInSeconds: 60 }),
    ).toBeUndefined();
  });
});
