/** First values, to adjust with the pilot (P-06). The ones that others also use are in `limits.ts`. */

/** Turns without moving forward, in a row, that pass the conversation to a person (D-109). */
export const STALLED_TURNS_LIMIT = 2;

/** Answers of the bot in a conversation within the window. A person takes over the ones beyond. */
export const TURN_RATE_LIMIT = 20;
export const TURN_RATE_WINDOW_MS = 5 * 60_000;

/** Characters that a turn reads, adding up its messages and transcriptions. */
export const TURN_TEXT_LIMIT = 3_000;

/** Voice notes that a turn pays to transcribe. */
export const VOICE_NOTES_PER_TURN = 5;

/** Images that a turn keeps, from the newest. */
export const IMAGES_PER_TURN = 5;

/** From this likelihood on, the text does not reach the model. */
export const INJECTION_THRESHOLD = 0.9;

/** Wait before looking for turns again when Postgres does not answer. */
export const TURN_ERROR_PAUSE_MS = 5_000;
