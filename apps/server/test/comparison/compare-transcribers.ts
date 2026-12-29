import type { Transcriber } from '../../src/platform/ai/transcriber.js';
import { TRANSCRIPTION_LIMIT_MS } from '../../src/platform/config/limits.js';
import { reasonOf } from './compare-agents.js';
import type { Comparison, TranscriberCandidate } from './comparison-folder.js';
import { wordErrors, type WordErrors } from './word-errors.js';

export interface NoteResult extends WordErrors {
  name: string;
  seconds: number;
  said: string;
  /** Null if it did not answer: then it has no errors to count. */
  heard: string | null;
  waitMs: number;
}

export interface TranscriberResult {
  candidate: TranscriberCandidate;
  notes: NoteResult[];
  failures: Record<string, number>;
}

/** The same notes to each one, one at a time and with the time that a turn gives them. */
export async function compareTranscribers(
  { candidates, voiceNotes }: NonNullable<Comparison['transcribers']>,
  connect: (candidate: TranscriberCandidate) => Transcriber,
): Promise<TranscriberResult[]> {
  const results: TranscriberResult[] = [];
  for (const candidate of candidates) {
    const transcriber = connect(candidate);
    const notes: NoteResult[] = [];
    const failures: Record<string, number> = {};
    for (const { name, content, seconds, text: said } of voiceNotes) {
      const startedAt = performance.now();
      const result = await transcriber.transcribe({
        content,
        mimeType: 'audio/ogg',
        timeoutMs: TRANSCRIPTION_LIMIT_MS,
      });
      const waitMs = performance.now() - startedAt;
      const heard = result.ok ? result.value.text : null;
      const counted = wordErrors(said, heard ?? '');
      notes.push({
        ...{ name, seconds, said, heard, waitMs },
        errors: heard === null ? 0 : counted.errors,
        words: counted.words,
      });
      if (!result.ok) {
        const reason = reasonOf(result.failure);
        failures[reason] = (failures[reason] ?? 0) + 1;
      }
    }
    results.push({ candidate, notes, failures });
  }
  return results;
}
