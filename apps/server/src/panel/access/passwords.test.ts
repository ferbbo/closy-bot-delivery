import { lookup } from 'node:dns/promises';

import { describe, expect, it } from '@jest/globals';

import { hashPassword, isPassword, newPassword } from './passwords.js';

describe('passwords', () => {
  it('recognizes the one that was hashed, and no other', async () => {
    const hash = await hashPassword('ñandú 2026');

    expect(await isPassword('ñandú 2026', hash)).toBe(true);
    expect(await isPassword('ñandu 2026', hash)).toBe(false);
    expect(await isPassword('', hash)).toBe(false);
  });

  it('never gives the same hash twice, and does not carry the password', async () => {
    const [one, other] = [await hashPassword('clave'), await hashPassword('clave')];

    expect(one).not.toBe(other);
    expect(one).not.toContain('clave');
  });

  it.each(['!', '', 'scrypt1', 'scrypt1$c2Fs$', 'scrypt1$!!$!!', 'scrypt1$c2Fs$c2Fs'])(
    'does not recognize any password in %j',
    async (hash) => {
      expect(await isPassword('', hash)).toBe(false);
      expect(await isPassword('!', hash)).toBe(false);
    },
  );

  it('takes as long when there is no account as when there is one', async () => {
    const hash = await hashPassword('clave');
    const time = async (stored: string | null) => {
      const start = process.hrtime.bigint();
      for (let round = 0; round < 5; round += 1) {
        await isPassword('otra', stored);
      }
      return Number(process.hrtime.bigint() - start);
    };

    const [existing, missing, unset] = [await time(hash), await time(null), await time('!')];
    expect(missing).toBeGreaterThan(existing / 3);
    expect(unset).toBeGreaterThan(existing / 3);
  });

  // Node does both in the same four threads. A webhook that needs a new connection to Postgres would
  // wait behind every password in the queue, and give up after 5 seconds.
  it('leaves room to look up the address of Postgres during a flood', async () => {
    let finished = 0;
    const flood = Array.from({ length: 40 }, async () => {
      await isPassword('una clave', null);
      finished += 1;
    });

    await lookup('localhost');

    expect(finished).toBeLessThan(10);
    await Promise.all(flood);
    expect(finished).toBe(40);
  });

  it('makes passwords that nobody guesses, and that can be read aloud', () => {
    const made = Array.from({ length: 200 }, () => newPassword());

    expect(new Set(made).size).toBe(made.length);
    for (const password of made) {
      expect(password).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
      expect(password).not.toMatch(/[lio01]/);
    }
  });
});
