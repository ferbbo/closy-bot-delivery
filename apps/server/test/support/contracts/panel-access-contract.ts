import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { PanelAccess, SignInRequest } from '../../../src/panel/access/panel-access.js';
import type { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import {
  PANEL_SESSION_MS,
  SIGN_IN_ATTEMPTS_LIMIT,
  SIGN_IN_PAUSE_MS,
} from '../../../src/platform/config/limits.js';
import type { ContractHarness } from './harness.js';

export interface PanelAccessHarness extends Omit<ContractHarness, 'inRestaurant'> {
  access: PanelAccess;
  /** The one of the access. */
  clock: FakeClock;
  createStaffUser: (
    restaurantId: string,
    account: { username: string; password: string },
  ) => Promise<string>;
  deactivate: (staffUserId: string) => Promise<void>;
  setPassword: (staffUserId: string, password: string) => Promise<void>;
}

/** What every implementation of `PanelAccess` must meet. */
export function describePanelAccessContract(
  name: string,
  create: () => Promise<PanelAccessHarness>,
): void {
  describe(`contract of the access to the panel: ${name}`, () => {
    const password = 'una clave larga';
    let harness: PanelAccessHarness;
    let restaurantId: string;
    let username: string;
    let staffUserId: string;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      username = `ana.${randomUUID()}`;
      staffUserId = await harness.createStaffUser(restaurantId, { username, password });
    });

    const signIn = (request: Partial<SignInRequest> = {}) =>
      harness.access.signIn({ username, password, origin: '192.0.2.1', ...request });

    const openSession = async (request: Partial<SignInRequest> = {}): Promise<string> => {
      const result = await signIn(request);
      if (result.outcome !== 'signed_in') {
        throw new Error(`No se pudo iniciar sesión: ${result.outcome}`);
      }
      return result.token;
    };

    const failUntilTheLimit = async () => {
      for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
        expect(await signIn({ password: 'otra' })).toEqual({ outcome: 'rejected' });
      }
    };

    it('opens a session that says who it is and in which restaurant', async () => {
      const result = await signIn();

      expect(result).toMatchObject({
        outcome: 'signed_in',
        session: { restaurantId, staffUserId, role: 'staff' },
      });
      const session = await harness.access.sessionOf(await openSession());
      expect(session).toEqual('session' in result ? result.session : undefined);
      expect(session?.name).not.toBe('');
      expect(session?.restaurantName).not.toBe('');
    });

    it('does not look at the capitals or the spaces around the username', async () => {
      expect(await signIn({ username: ` ${username.toUpperCase()} ` })).toMatchObject({
        outcome: 'signed_in',
        session: { staffUserId },
      });
    });

    it('answers the same to a wrong password, an unknown username and an inactive account', async () => {
      const inactive = `luis.${randomUUID()}`;
      await harness.deactivate(
        await harness.createStaffUser(restaurantId, { username: inactive, password }),
      );

      expect(await signIn({ password: 'otra clave' })).toEqual({ outcome: 'rejected' });
      expect(await signIn({ username: `nadie.${randomUUID()}` })).toEqual({ outcome: 'rejected' });
      expect(await signIn({ username: inactive })).toEqual({ outcome: 'rejected' });
    });

    it('does not accept a token that it did not give', async () => {
      const token = await openSession();
      // Not the last one: in base64url it may have bits that mean nothing.
      const middle = Math.floor(token.length / 2);
      const letter = token[middle] === 'A' ? 'B' : 'A';
      const changed = token.slice(0, middle) + letter + token.slice(middle + 1);

      for (const other of ['', 'x', randomUUID(), changed, `${token}A`]) {
        expect(await harness.access.sessionOf(other)).toBeNull();
      }
    });

    it('ends the session when its time is over', async () => {
      const token = await openSession();

      harness.clock.advance(PANEL_SESSION_MS - 1_000);
      expect(await harness.access.sessionOf(token)).toMatchObject({ staffUserId });
      harness.clock.advance(1_000);
      expect(await harness.access.sessionOf(token)).toBeNull();
    });

    it('ends the session when the account is deactivated', async () => {
      const token = await openSession();
      await harness.deactivate(staffUserId);

      expect(await harness.access.sessionOf(token)).toBeNull();
    });

    it('ends the sessions of a person when their password changes, and only theirs', async () => {
      const other = `luis.${randomUUID()}`;
      await harness.createStaffUser(restaurantId, { username: other, password });
      const [token, otherToken] = [await openSession(), await openSession({ username: other })];

      await harness.setPassword(staffUserId, 'una clave nueva');

      expect(await harness.access.sessionOf(token)).toBeNull();
      expect(await harness.access.sessionOf(otherToken)).not.toBeNull();
      expect(await signIn()).toEqual({ outcome: 'rejected' });
      expect(await signIn({ password: 'una clave nueva' })).toMatchObject({ outcome: 'signed_in' });
    });

    it('makes whoever keeps failing wait, even with the right password', async () => {
      await failUntilTheLimit();

      expect(await signIn()).toEqual({ outcome: 'too_many_attempts' });
      harness.clock.advance(SIGN_IN_PAUSE_MS - 1_000);
      expect(await signIn()).toEqual({ outcome: 'too_many_attempts' });
      harness.clock.advance(1_000);
      expect(await signIn()).toMatchObject({ outcome: 'signed_in' });
    });

    it('makes an unknown username and an inactive account wait too, without saying who exists', async () => {
      const inactive = `luis.${randomUUID()}`;
      await harness.deactivate(
        await harness.createStaffUser(restaurantId, { username: inactive, password }),
      );

      for (const wanted of [`nadie.${randomUUID()}`, inactive]) {
        for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
          expect(await signIn({ username: wanted })).toEqual({ outcome: 'rejected' });
        }
        expect(await signIn({ username: wanted })).toEqual({ outcome: 'too_many_attempts' });
      }
    });

    it('does not make wait another place, another person nor who is already in', async () => {
      const other = `luis.${randomUUID()}`;
      await harness.createStaffUser(restaurantId, { username: other, password });
      const token = await openSession();
      await failUntilTheLimit();

      expect(await signIn({ origin: '192.0.2.2' })).toMatchObject({ outcome: 'signed_in' });
      expect(await signIn({ username: other })).toMatchObject({ outcome: 'signed_in' });
      expect(await harness.access.sessionOf(token)).not.toBeNull();
    });

    it('forgets the failures once the person gets in', async () => {
      for (let attempt = 1; attempt < SIGN_IN_ATTEMPTS_LIMIT; attempt += 1) {
        await signIn({ password: 'otra' });
      }
      await openSession();

      expect(await signIn({ password: 'otra' })).toEqual({ outcome: 'rejected' });
      expect(await signIn()).toMatchObject({ outcome: 'signed_in' });
    });
  });
}
