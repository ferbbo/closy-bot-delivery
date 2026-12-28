import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';

/** Names the cost below. Another cost needs another name, so that the old hashes still work. */
const VERSION = 'scrypt1';
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const STORED = /^scrypt1\$([\w-]{22})\$([\w-]{43})$/;

/** Compared when there is no hash, so that the time does not say which accounts exist. */
const NOBODY = { salt: randomBytes(SALT_BYTES), hash: randomBytes(HASH_BYTES) };

/**
 * Each one takes one of the four threads of Node, which also look up the address of Postgres. With
 * all of them busy, the webhook of WhatsApp would wait behind the passwords.
 */
const HASHES_AT_ONCE = 2;
let hashing = 0;
const waiting: (() => void)[] = [];

/** Without the letters and numbers that are mistaken for others: l, i, o, 0 and 1. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const GROUPS = 4;
const GROUP_LENGTH = 4;

/** For `staff_users.password_hash`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt);
  return [VERSION, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/** False, after the same time, if there is no hash or if it is not one of ours. */
export async function isPassword(password: string, stored: string | null): Promise<boolean> {
  const [, salt, hash] = STORED.exec(stored ?? '') ?? [];
  const known =
    salt !== undefined && hash !== undefined
      ? { salt: Buffer.from(salt, 'base64url'), hash: Buffer.from(hash, 'base64url') }
      : null;
  const expected = known ?? NOBODY;
  const isSame = timingSafeEqual(await derive(password, expected.salt), expected.hash);
  return known !== null && isSame;
}

/** Nobody chooses their own: one that is easy to guess would open the panel from anywhere (D-141). */
export function newPassword(): string {
  const group = () =>
    Array.from({ length: GROUP_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  return Array.from({ length: GROUPS }, group).join('-');
}

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (hashing >= HASHES_AT_ONCE) {
    // Whoever ends leaves its place to the first one waiting, so the count does not change.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    hashing += 1;
  }
  try {
    return await scryptKey(password, salt);
  } finally {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      hashing -= 1;
    }
  }
}

function scryptKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // The same accent may be written in two ways, depending on the keyboard.
    scrypt(password.normalize('NFKC'), salt, HASH_BYTES, COST, (error, key) => {
      if (error) {
        reject(error);
      } else {
        resolve(key);
      }
    });
  });
}
