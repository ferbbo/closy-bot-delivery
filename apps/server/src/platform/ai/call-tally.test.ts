import { beforeEach, describe, expect, it } from '@jest/globals';

import { FakeClock } from '../clock/fake-clock.js';
import { CallTally, CountedLanguageModel, CountedTranscriber } from './call-tally.js';
import { FakeLanguageModel, FakeTranscriber } from './fake-ai.js';

describe('CallTally', () => {
  let clock: FakeClock;
  let tally: CallTally;

  beforeEach(() => {
    clock = new FakeClock('2026-12-29T00:00:00Z');
    tally = new CallTally(clock);
  });

  const record = (succeeded: number, failed: number) => {
    for (let call = 0; call < succeeded + failed; call += 1) {
      tally.record(call < succeeded);
    }
  };

  it('gives the share of the calls that failed', () => {
    record(18, 2);

    expect(tally.failedShare()).toBe(0.1);
  });

  it('says nothing with few calls: one of three is not a trend', () => {
    record(2, 1);

    expect(tally.failedShare()).toBeNull();
  });

  it('forgets the ones of more than five minutes ago', () => {
    record(0, 10);
    clock.advance(5 * 60_000);
    record(10, 0);

    expect(tally.failedShare()).toBe(0);
  });

  it('counts what the model and the transcriber answer', async () => {
    const model = new FakeLanguageModel();
    model.replies.failNext({ reason: 'timeout' }, { reason: 'rate_limited' });
    const transcriber = new FakeTranscriber();
    transcriber.transcriptions.failNext({ reason: 'unavailable' });
    const countedModel = new CountedLanguageModel(model, tally);
    const countedTranscriber = new CountedTranscriber(transcriber, tally);
    const request = { instructions: '', messages: [], tools: [], maxOutputTokens: 1 };
    for (let call = 0; call < 6; call += 1) {
      await countedModel.reply({ ...request, timeoutMs: 1_000 });
      await countedTranscriber.transcribe({
        content: new Uint8Array(),
        mimeType: 'audio/ogg',
        timeoutMs: 1_000,
      });
    }

    expect(tally.failedShare()).toBe(3 / 12);
  });
});
