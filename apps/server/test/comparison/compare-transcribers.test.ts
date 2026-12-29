import { expect, it } from '@jest/globals';

import { FakeTranscriber } from '../../src/platform/ai/fake-ai.js';
import { fakeVoiceNote } from '../../src/platform/whatsapp/fake-voice-note.js';
import { compareTranscribers } from './compare-transcribers.js';

const note = (name: string, seconds: number, text: string) => ({
  name,
  seconds,
  text,
  content: fakeVoiceNote({ seconds }),
});

it('gives each transcriber the same notes, and does not judge what it did not answer', async () => {
  const candidates = ['good', 'deaf'].map((name) => ({
    name,
    provider: 'groq' as const,
    model: name,
    pricePerMinute: null,
  }));
  const [good, deaf] = [new FakeTranscriber(), new FakeTranscriber()];
  good.transcriptions.answerNext({ text: 'Dos papas, por favor' }, { text: 'Sí confirmo' });
  deaf.transcriptions.answerNext({ text: 'Doce papas' });
  deaf.transcriptions.failNext({ reason: 'timeout' });

  const results = await compareTranscribers(
    {
      candidates,
      voiceNotes: [note('a.ogg', 4, 'dos papas por favor'), note('b.ogg', 2, 'Sí, confirmo')],
    },
    ({ name }) => (name === 'good' ? good : deaf),
  );

  expect(results).toMatchObject([
    {
      candidate: { name: 'good' },
      notes: [
        { name: 'a.ogg', heard: 'Dos papas, por favor', errors: 0, words: 4 },
        { name: 'b.ogg', heard: 'Sí confirmo', errors: 0, words: 2 },
      ],
      failures: {},
    },
    {
      candidate: { name: 'deaf' },
      notes: [
        { name: 'a.ogg', heard: 'Doce papas', errors: 3, words: 4 },
        { name: 'b.ogg', heard: null },
      ],
      failures: { timeout: 1 },
    },
  ]);
  expect(good.transcriptions.requests.map(({ timeoutMs }) => timeoutMs)).toEqual([10_000, 10_000]);
});
