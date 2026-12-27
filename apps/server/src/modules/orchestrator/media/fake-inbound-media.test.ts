import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { describeInboundMediaContract } from '../../../../test/support/contracts/inbound-media-contract.js';
import { Deadline } from '../../../platform/clock/deadline.js';
import { FakeClock } from '../../../platform/clock/fake-clock.js';
import { VOICE_NOTE_LIMIT_SECONDS } from '../../../platform/config/limits.js';
import { FakeInboundMedia } from './fake-inbound-media.js';

describeInboundMediaContract('FakeInboundMedia', () => {
  const media = new FakeInboundMedia();
  return Promise.resolve({
    media,
    clock: new FakeClock('2026-12-28T00:30:00Z'),
    createRestaurant: () => Promise.resolve(randomUUID()),
    createVoiceNote: (_restaurantId, { seconds = 5, says = 'Hola' } = {}) => {
      const messageId = randomUUID();
      if (seconds > VOICE_NOTE_LIMIT_SECONDS) {
        media.setVoiceNote(messageId, { outcome: 'too_long' });
      } else if (says === '') {
        media.setVoiceNote(messageId, { outcome: 'not_understood' });
      } else {
        media.setVoiceNote(messageId, { outcome: 'transcribed', text: says });
      }
      return Promise.resolve(messageId);
    },
    createImage: () => Promise.resolve(randomUUID()),
    willBeMissing: () => {
      media.failNext({ outcome: 'missing' });
    },
    willFail: () => {
      media.failNext({ outcome: 'failed' });
    },
    transcriptions: () => media.transcribed.length,
    storedTextOf: (_restaurantId, messageId) => Promise.resolve(media.textOf(messageId)),
    close: () => Promise.resolve(),
  });
});

describe('FakeInboundMedia', () => {
  it('hears the same in every voice note when the test does not decide it', async () => {
    const media = new FakeInboundMedia();

    expect(
      await media.transcribe({
        restaurantId: randomUUID(),
        messageId: randomUUID(),
        deadline: new Deadline(new FakeClock('2026-12-28T00:30:00Z'), 1_000),
      }),
    ).toEqual({ outcome: 'transcribed', text: 'Transcripción de prueba' });
  });
});
