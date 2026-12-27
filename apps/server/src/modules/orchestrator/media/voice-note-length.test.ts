import { describe, expect, it } from '@jest/globals';

import { fakeVoiceNote } from '../../../platform/whatsapp/fake-voice-note.js';
import { voiceNoteSeconds } from './voice-note-length.js';

const joined = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

describe('voiceNoteSeconds', () => {
  it.each([0, 1, 5, 60, 61, 600])('measures a note of %i seconds', (seconds) => {
    expect(voiceNoteSeconds(fakeVoiceNote({ seconds }))).toBe(seconds);
  });

  it('D-118 counts whole seconds, as the phone shows them', () => {
    expect(voiceNoteSeconds(fakeVoiceNote({ seconds: 60.9 }))).toBe(60);
  });

  it.each([
    // The first byte of each packet says how long it is.
    ['of 60 ms', 0b0_1011_000, 60],
    ['of 10 ms, hybrid', 0b0_1100_000, 10],
    ['of 2.5 ms', 0b1_0000_000, 2.5],
    ['of 20 ms, twice', 0b0_1001_001, 40],
  ])('reads packets %s', (_name, header, packetMs) => {
    expect(voiceNoteSeconds(fakeVoiceNote({ seconds: 3, header, packetMs }))).toBe(3);
  });

  it('D-118 does not believe a file that says that it is shorter', () => {
    expect(voiceNoteSeconds(fakeVoiceNote({ seconds: 90, announcedSeconds: 5 }))).toBe(90);
  });

  it('counts the silence that was not recorded', () => {
    expect(voiceNoteSeconds(fakeVoiceNote({ seconds: 5, announcedSeconds: 90 }))).toBe(90);
  });

  it('adds up a file with several recordings', () => {
    const two = joined(fakeVoiceNote({ seconds: 40 }), fakeVoiceNote({ seconds: 40 }));

    expect(voiceNoteSeconds(two)).toBe(80);
  });

  it('counts once a packet that comes in several pieces', () => {
    const comment = 'x'.repeat(10_000);

    expect(voiceNoteSeconds(fakeVoiceNote({ seconds: 4.9, comment }))).toBe(4);
  });

  it('reads a file that is a part of a larger buffer', () => {
    const note = fakeVoiceNote({ seconds: 4 });

    expect(voiceNoteSeconds(joined(new Uint8Array(7), note).subarray(7))).toBe(4);
  });

  const note = fakeVoiceNote({ seconds: 5 });
  const lastPageAt = Buffer.from(note).lastIndexOf('OggS');
  const withByte = (at: number, value: number) => {
    const changed = Uint8Array.from(note);
    changed[at] = value;
    return changed;
  };
  /** A page whose only packet never ends, as the next page does not continue it. */
  const unfinished = new Uint8Array(28 + 255);
  unfinished.set(new TextEncoder().encode('OggS'));
  unfinished.set([1, 255], 26);
  const withAnotherCodec = Uint8Array.from(note);
  withAnotherCodec.set(new TextEncoder().encode('Speex'), 28);

  it.each([
    ['is empty', new Uint8Array()],
    ['is not an OGG', new TextEncoder().encode('ID3 un archivo de música cualquiera, no una nota')],
    ['has another codec', withAnotherCodec],
    ['only has the beginning of a page', note.subarray(0, 20)],
    ['is cut short', note.subarray(0, note.length - 1)],
    ['has something after it', joined(note, new Uint8Array(3))],
    // Either one hides packets from whoever only adds up the ones that begin in order.
    ['mixes two recordings', withByte(lastPageAt + 14, 7)],
    ['continues a packet that had ended', withByte(lastPageAt + 5, 1)],
    [
      'leaves a packet without its end',
      joined(note.subarray(0, lastPageAt), unfinished, note.subarray(lastPageAt)),
    ],
    ['starts in the middle', note.subarray(47)],
  ])('does not measure one that %s', (_name, content) => {
    expect(voiceNoteSeconds(content)).toBeNull();
  });
});
