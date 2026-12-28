import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { hashPassword } from '../../../../src/panel/access/passwords.js';
import { PostgresPanelAccess } from '../../../../src/panel/access/postgres-panel-access.js';
import { FakeClock } from '../../../../src/platform/clock/fake-clock.js';
import { SIGN_IN_ATTEMPTS_LIMIT } from '../../../../src/platform/config/limits.js';
import { describePanelAccessContract } from '../../../support/contracts/panel-access-contract.js';
import { recordingLogger } from '../../../support/recording-logger.js';
import { createRestaurant } from '../../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../support/test-database.js';

const SECRET = 'un secreto de prueba';
const PASSWORD = 'una clave larga';
const START = '2026-12-28T00:30:00Z';

async function createStaffUser(
  { owner }: TestDatabase,
  restaurantId: string,
  { username, password }: { username: string; password: string },
): Promise<string> {
  const staffUserId = randomUUID();
  await owner.query(
    `INSERT INTO staff_users (id, restaurant_id, name, username, password_hash)
     VALUES ($1, $2, 'Ana', $3, $4)`,
    [staffUserId, restaurantId, username, await hashPassword(password)],
  );
  return staffUserId;
}

describePanelAccessContract('PostgresPanelAccess', async () => {
  const db = await createTestDatabase();
  const clock = new FakeClock(START);
  return {
    access: new PostgresPanelAccess(db.database, clock, SECRET, recordingLogger().logger),
    clock,
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    close: () => db.drop(),
    createStaffUser: (restaurantId, account) => createStaffUser(db, restaurantId, account),
    deactivate: async (staffUserId) => {
      await db.owner.query('UPDATE staff_users SET active = false WHERE id = $1', [staffUserId]);
    },
    setPassword: async (staffUserId, password) => {
      await db.owner.query('UPDATE staff_users SET password_hash = $2 WHERE id = $1', [
        staffUserId,
        await hashPassword(password),
      ]);
    },
  };
});

describe('PostgresPanelAccess', () => {
  let db: TestDatabase;
  let restaurantId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    ({ restaurantId } = await createRestaurant(db.owner));
  });

  afterAll(async () => {
    await db.drop();
  });

  const accessWith = (secret: string, logger = recordingLogger().logger) =>
    new PostgresPanelAccess(db.database, new FakeClock(START), secret, logger);

  const newAccount = async () => {
    const account = { username: `ana.${randomUUID()}`, password: PASSWORD };
    await createStaffUser(db, restaurantId, account);
    return { ...account, origin: '192.0.2.1' };
  };

  it('gives a token that the cookie can carry as it is, without the password or its hash', async () => {
    const result = await accessWith(SECRET).signIn(await newAccount());
    if (result.outcome !== 'signed_in') {
      throw new Error('No entró');
    }

    expect(result.token).toMatch(/^[\w.-]+$/);
    const { rows } = await db.owner.query<{ hash: string }>(
      'SELECT password_hash AS hash FROM staff_users WHERE id = $1',
      [result.session.staffUserId],
    );
    const payload = Buffer.from(result.token.split('.')[0] ?? '', 'base64url').toString();
    expect(payload).not.toContain(rows[0]?.hash);
    expect(payload).not.toContain(PASSWORD);
  });

  it('does not accept a session signed with another secret', async () => {
    const result = await accessWith('otro secreto').signIn(await newAccount());
    const token = 'token' in result ? result.token : '';

    expect(await accessWith('otro secreto').sessionOf(token)).not.toBeNull();
    expect(await accessWith(SECRET).sessionOf(token)).toBeNull();
  });

  it('counts the attempts that arrive at once, and says once in the logs that it had to stop', async () => {
    const { logger, records } = recordingLogger();
    const access = accessWith(SECRET, logger);
    const account = await newAccount();

    const results = await Promise.all(
      Array.from({ length: SIGN_IN_ATTEMPTS_LIMIT * 2 }, () =>
        access.signIn({ ...account, password: 'otra' }),
      ),
    );

    const count = (outcome: string) => results.filter((one) => one.outcome === outcome).length;
    expect(count('rejected')).toBe(SIGN_IN_ATTEMPTS_LIMIT);
    expect(count('too_many_attempts')).toBe(SIGN_IN_ATTEMPTS_LIMIT);
    expect(records.map(({ level }) => level)).toEqual(['warn']);
    expect(JSON.stringify(records)).not.toContain(account.username);
  });

  it('nobody enters an account whose password was never set', async () => {
    const { username } = await createRestaurant(db.owner);

    for (const password of ['!', '', PASSWORD]) {
      const request = { username, password, origin: '192.0.2.1' };
      expect(await accessWith(SECRET).signIn(request)).toEqual({ outcome: 'rejected' });
    }
  });

  it('does not count as an attempt one that the database could not answer', async () => {
    const access = accessWith(SECRET);
    const account = await newAccount();
    await db.owner.query('ALTER FUNCTION find_staff_user_by_username RENAME TO away');
    for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
      await expect(access.signIn(account)).rejects.toThrow();
    }
    await db.owner.query('ALTER FUNCTION away RENAME TO find_staff_user_by_username');

    expect(await access.signIn(account)).toMatchObject({ outcome: 'signed_in' });
  });
});
