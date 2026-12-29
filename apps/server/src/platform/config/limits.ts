/** Limits and times of docs/arquitectura.md, named in a single place. */

/** Time a process has to finish what it is doing after it is asked to stop. */
export const SHUTDOWN_LIMIT_MS = 30_000;

/** Time to open a connection to Postgres. */
export const DATABASE_CONNECTION_LIMIT_MS = 5_000;

/** Time a query may wait for a row or a claim that another transaction holds. */
export const DATABASE_LOCK_LIMIT_MS = 2_000;

/** Time a single query may take. */
export const DATABASE_STATEMENT_LIMIT_MS = 5_000;

/** Time Postgres keeps the locks of a transaction whose process stopped talking to it. */
export const DATABASE_IDLE_TRANSACTION_LIMIT_MS = 10_000;

/** A turn starts this long after the last message, so that messages in a row get one answer… */
export const TURN_GROUPING_MS = 3_000;

/** …but never later than this after the first one. */
export const TURN_GROUPING_LIMIT_MS = 10_000;

/** Characters that Meta admits in a text message. */
export const MESSAGE_TEXT_LIMIT = 4_096;

/** Time Meta has to answer when a message is sent. */
export const WHATSAPP_SEND_LIMIT_MS = 10_000;

/** Waits before each retry of a message. After the last one, the message is failed. */
export const OUTBOX_RETRY_DELAYS_MS = [2_000, 10_000, 60_000, 300_000] as const;

/** Messages sent to Meta at the same time, each one of a different conversation. */
export const OUTBOX_PARALLEL_SENDS = 8;

/** Time between two looks at the outbox when there is nothing to send. */
export const OUTBOX_POLL_MS = 500;

/** Wait before looking again when Postgres does not answer. */
export const OUTBOX_ERROR_PAUSE_MS = 5_000;

/**
 * Time a sender has to send a message and write the result. Then another one takes it, in case the
 * first one died. It must be longer than the send limit, or a slow answer would be sent twice.
 */
export const OUTBOX_SEND_LEASE_MS = 30_000;

/**
 * Waits before writing again that Meta accepted a message, when Postgres does not answer. If it is
 * never written, the message is sent twice.
 */
export const OUTBOX_MARK_RETRY_DELAYS_MS = [500, 2_000, 5_000] as const;

/** Orders of a customer that the bot and the panel read at once, from the newest. */
export const RECENT_ORDERS_LIMIT = 10;

/** Time a worker has a conversation for itself. Then the watchdog gives it back to the queue. */
export const TURN_LEASE_MS = 60_000;

/** Time of a whole turn, for its calls to share. It must be shorter than the lease (D-13). */
export const TURN_LIMIT_MS = 45_000;

/** Waits before each retry of a turn. After the last one, a person takes the conversation. */
export const TURN_RETRY_DELAYS_MS = [2_000, 10_000] as const;

/** Time between two looks at the pending turns when there is none ready. */
export const TURN_POLL_MS = 500;

/** Time between two looks at the leases that expired. */
export const WATCHDOG_POLL_MS = 5_000;

/** A conversation without messages for this long is closed, if it has no order on its way (P-07). */
export const CONVERSATION_IDLE_LIMIT_MS = 24 * 60 * 60 * 1_000;

/** Messages of the thread that the model receives, besides the ones it has to answer. */
export const THREAD_HISTORY_LIMIT = 12;

/** Times that the model may ask for tools in a turn. */
export const TOOL_ROUNDS_LIMIT = 4;

/** Time a tool may take. */
export const TOOL_LIMIT_MS = 2_000;

/** Time of a call to the model of the agent. */
export const MODEL_LIMIT_MS = 20_000;

/** Tokens of an answer of the model. */
export const MODEL_OUTPUT_TOKENS = 300;

/** Time of a question to the decider or to the injection guard. The code can do without them. */
export const DECISION_LIMIT_MS = 3_000;

/** A longer voice note is not transcribed (F-22). */
export const VOICE_NOTE_LIMIT_SECONDS = 60;

/** Time to turn a voice note into text. */
export const TRANSCRIPTION_LIMIT_MS = 10_000;

/** Voice notes that are transcribed at once. */
export const PARALLEL_TRANSCRIPTIONS = 4;

/** Time to download a file from Meta, and time to save it in the bucket. */
export const MEDIA_TRANSFER_LIMIT_MS = 10_000;

/** The largest file that WhatsApp admits for a voice note. An image is smaller. */
export const MEDIA_SIZE_LIMIT_BYTES = 16 * 1024 * 1024;

/** Time a session of the panel lasts: a long shift. Then the person signs in again. */
export const PANEL_SESSION_MS = 12 * 60 * 60 * 1_000;

/** Wrong passwords in a row for a username from the same place, before making it wait… */
export const SIGN_IN_ATTEMPTS_LIMIT = 10;

/** …this long after the last one. */
export const SIGN_IN_PAUSE_MS = 15 * 60 * 1_000;

/** Time between two looks at the signals of the system… */
export const SIGNALS_POLL_MS = 30_000;

/** …and at the ones that compare two weeks, which read more. */
export const WEEKLY_SIGNALS_POLL_MS = 60 * 60 * 1_000;

/**
 * Time Postgres has to answer each of those reads. It is more than what a connection and a query
 * may take, for when Postgres does not even enforce that.
 */
export const SIGNALS_READ_LIMIT_MS = 10_000;

/** Time to deliver a notice to whoever operates the system. */
export const OPS_NOTICE_LIMIT_MS = 10_000;

/** Messages of a thread that the panel reads at once, from the newest. */
export const THREAD_PAGE_SIZE = 50;

/** For each thing that the onboarding command asks of Meta: a person is waiting for it. */
export const META_ACCOUNT_LIMIT_MS = 15_000;
