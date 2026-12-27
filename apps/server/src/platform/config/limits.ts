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

/** Time Meta has to answer when a message is sent. */
export const WHATSAPP_SEND_LIMIT_MS = 10_000;

/** Waits before each retry of a message. After the last one, the message is failed. */
export const OUTBOX_RETRY_DELAYS_MS = [2_000, 10_000, 60_000, 300_000] as const;
