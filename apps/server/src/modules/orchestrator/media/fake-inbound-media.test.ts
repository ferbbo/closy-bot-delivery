import { randomUUID } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { describeInboundMediaContract } from '../../../../test/support/contracts/inbound-media-contract.js';
import { Deadline } from '../../../platform/clock/deadline.js';
import { FakeClock } from '../../../platform/clock/fake-clock.js';
import { VOICE_NOTE_LIMIT_SECONDS } from '../../../platform/config/limits.js';
import { FakeInboundMedia } from './fake-inbound-media.js';
import type { MediaProblem, VoiceNoteOutcome } from './inbound-media.js';

/** The files have no content here: what each one gives is decided when it is asked for. */
class ScriptedMedia extends FakeInboundMedia {
  readonly notes = new Map<string, VoiceNoteOutcome>();
  problem: MediaProblem | undefined;

  override transcribe(request: Parameters<FakeInboundMedia['transcribe']>[0]) {
    const outcome = this.takeProblem() ?? this.notes.get(request.messageId);
    if (outcome && request.deadline.remainingMs(1) > 0 && !this.texts.has(request.messageId)) {
      this.transcribeNext(outcome);
    }
    return super.transcribe(request);
  }

  override keepImage(request: Parameters<FakeInboundMedia['keepImage']>[0]) {
    const problem = this.takeProblem();
    if (problem) {
      this.keepNext(problem);
    }
    return super.keepImage(request);
  }

  private takeProblem(): MediaProblem | undefined {
    const { problem } = this;
    this.problem = undefined;
    return problem;
  }
}

describeInboundMediaContract('FakeInboundMedia', () => {
  const media = new ScriptedMedia();
  return Promise.resolve({
    media,
    clock: new FakeClock('2026-12-28T00:30:00Z'),
    createRestaurant: () => Promise.resolve(randomUUID()),
    createVoiceNote: (_restaurantId, { seconds = 5, says = 'Hola' } = {}) => {
      const messageId = randomUUID();
      const heard: VoiceNoteOutcome =
        says === '' ? { outcome: 'not_understood' } : { outcome: 'transcribed', text: says };
      media.notes.set(
        messageId,
        seconds > VOICE_NOTE_LIMIT_SECONDS ? { outcome: 'too_long' } : heard,
      );
      return Promise.resolve(messageId);
    },
    createImage: () => Promise.resolve(randomUUID()),
    willBeMissing: () => {
      media.problem = { outcome: 'missing' };
    },
    willFail: () => {
      media.problem = { outcome: 'failed' };
    },
    transcriptions: () => media.transcribed.length,
    storedTextOf: (_restaurantId, messageId) => Promise.resolve(media.texts.get(messageId) ?? null),
    close: () => Promise.resolve(),
  });
});

describe('FakeInboundMedia', () => {
  it('hears the same in every voice note when nothing is prepared', async () => {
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
