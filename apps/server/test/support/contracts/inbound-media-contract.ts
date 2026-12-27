import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { InboundMedia } from '../../../src/modules/orchestrator/media/inbound-media.js';
import { Deadline } from '../../../src/platform/clock/deadline.js';
import type { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import { TURN_LIMIT_MS, VOICE_NOTE_LIMIT_SECONDS } from '../../../src/platform/config/limits.js';

export interface InboundMediaHarness {
  media: InboundMedia;
  clock: FakeClock;
  createRestaurant: () => Promise<string>;
  /** Stored as the webhook leaves it, with its file waiting in Meta. Returns the message. */
  createVoiceNote: (
    restaurantId: string,
    note?: { seconds?: number; says?: string },
  ) => Promise<string>;
  createImage: (restaurantId: string) => Promise<string>;
  /** Meta no longer has the file of the next request. */
  willBeMissing: () => void;
  /** The next request fails for something that may work later. */
  willFail: () => void;
  /** How many voice notes were paid for. */
  transcriptions: () => number;
  /** Null while nobody transcribed it. */
  storedTextOf: (restaurantId: string, messageId: string) => Promise<string | null>;
  close: () => Promise<void>;
}

/** What every implementation of `InboundMedia` must meet. */
export function describeInboundMediaContract(
  name: string,
  create: () => Promise<InboundMediaHarness>,
): void {
  describe(`contract of the inbound media: ${name}`, () => {
    let harness: InboundMediaHarness;
    let restaurantId: string;
    let paidBefore: number;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      paidBefore = harness.transcriptions();
    });

    const request = (messageId: string) => ({
      restaurantId,
      messageId,
      deadline: new Deadline(harness.clock, TURN_LIMIT_MS),
    });
    const transcribe = (messageId: string) => harness.media.transcribe(request(messageId));
    const keepImage = (messageId: string) => harness.media.keepImage(request(messageId));
    const paid = () => harness.transcriptions() - paidBefore;
    const storedText = (messageId: string) => harness.storedTextOf(restaurantId, messageId);

    describe('transcribe', () => {
      it('F-22 T-11 says what the note says, writes it and pays for it once', async () => {
        const note = await harness.createVoiceNote(restaurantId, { says: 'Quiero unas papas' });
        const heard = { outcome: 'transcribed', text: 'Quiero unas papas' };

        expect(await transcribe(note)).toEqual(heard);
        expect(await storedText(note)).toBe('Quiero unas papas');
        expect(await transcribe(note)).toEqual(heard);

        expect(paid()).toBe(1);
      });

      it('says that it has no words, and does not pay for it again', async () => {
        const note = await harness.createVoiceNote(restaurantId, { says: '' });

        expect(await transcribe(note)).toEqual({ outcome: 'not_understood' });
        expect(await storedText(note)).toBe('');
        expect(await transcribe(note)).toEqual({ outcome: 'not_understood' });

        expect(paid()).toBe(1);
      });

      it('F-22 does not pay for one that is too long', async () => {
        const note = await harness.createVoiceNote(restaurantId, {
          seconds: VOICE_NOTE_LIMIT_SECONDS + 1,
        });

        expect(await transcribe(note)).toEqual({ outcome: 'too_long' });
        expect(await transcribe(note)).toEqual({ outcome: 'too_long' });

        expect(await storedText(note)).toBeNull();
        expect(paid()).toBe(0);
      });

      it('admits one that lasts exactly the limit', async () => {
        const note = await harness.createVoiceNote(restaurantId, {
          seconds: VOICE_NOTE_LIMIT_SECONDS,
        });

        expect(await transcribe(note)).toMatchObject({ outcome: 'transcribed' });
      });

      it('says that Meta no longer has it', async () => {
        const note = await harness.createVoiceNote(restaurantId);
        harness.willBeMissing();

        expect(await transcribe(note)).toEqual({ outcome: 'missing' });
        expect(await storedText(note)).toBeNull();
      });

      it('can be repeated after a failure', async () => {
        const note = await harness.createVoiceNote(restaurantId, { says: 'Hola' });
        harness.willFail();

        expect(await transcribe(note)).toEqual({ outcome: 'failed' });
        expect(await storedText(note)).toBeNull();
        expect(await transcribe(note)).toEqual({ outcome: 'transcribed', text: 'Hola' });
      });

      it('does not pay for anything when the turn has no time left', async () => {
        const note = await harness.createVoiceNote(restaurantId);
        const late = request(note);
        harness.clock.advance(TURN_LIMIT_MS);

        expect(await harness.media.transcribe(late)).toEqual({ outcome: 'failed' });
        expect(paid()).toBe(0);
      });
    });

    describe('keepImage', () => {
      it('T-36 keeps it in the folder of its restaurant, always in the same place', async () => {
        const image = await harness.createImage(restaurantId);

        const first = await keepImage(image);

        expect(first).toEqual({
          outcome: 'kept',
          mediaKey: expect.stringMatching(`^restaurantes/${restaurantId}/`) as unknown,
        });
        expect(await keepImage(image)).toEqual(first);
      });

      it('says that Meta no longer has it, or that it is worth trying again', async () => {
        const image = await harness.createImage(restaurantId);

        harness.willBeMissing();
        expect(await keepImage(image)).toEqual({ outcome: 'missing' });
        harness.willFail();
        expect(await keepImage(image)).toEqual({ outcome: 'failed' });

        expect(await keepImage(image)).toMatchObject({ outcome: 'kept' });
      });

      it('fails when the turn has no time left', async () => {
        const late = request(await harness.createImage(restaurantId));
        harness.clock.advance(TURN_LIMIT_MS);

        expect(await harness.media.keepImage(late)).toEqual({ outcome: 'failed' });
      });
    });
  });
}
