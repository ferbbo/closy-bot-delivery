import type { Deadline } from '../../../platform/clock/deadline.js';

/** A message of the customer that has a file in Meta, and how long there is to work on it. */
export interface FileRequest {
  restaurantId: string;
  messageId: string;
  /** Of the whole turn: the download, the transcription and the bucket share it. */
  deadline: Deadline;
}

export type VoiceNoteOutcome =
  | { outcome: 'transcribed'; text: string }
  /** No words in it: the bot asks to repeat it or to write. It is not transcribed again either. */
  | { outcome: 'not_understood' }
  /** More than `VOICE_NOTE_LIMIT_SECONDS`. Nobody paid for its transcription (F-22). */
  | { outcome: 'too_long' }
  | MediaProblem;

export type ImageOutcome =
  /** For `messages.media_key`, which whoever closes the turn writes. */
  { outcome: 'kept'; mediaKey: string } | MediaProblem;

export type MediaProblem =
  /** Meta refuses to give it, and repeating it is useless: the bot asks to send it again. */
  | { outcome: 'missing' }
  /** Meta, the transcriber or the bucket did not answer: the turn is worth repeating. */
  | { outcome: 'failed' };

/**
 * The files that a customer sends. It is called while the turn runs, with no transaction open, and
 * after the checks that do not need the file: who attends, the hours and the limits (H-10).
 */
export abstract class InboundMedia {
  /**
   * What the voice note says. The text is written in its message before returning: it is the only
   * thing that a turn writes before it closes, so that repeating it does not pay twice (T-11). One
   * without words leaves an empty text.
   */
  abstract transcribe(request: FileRequest): Promise<VoiceNoteOutcome>;

  /** Keeps the image in the bucket. It writes nothing in the database, and can be repeated. */
  abstract keepImage(request: FileRequest): Promise<ImageOutcome>;
}
