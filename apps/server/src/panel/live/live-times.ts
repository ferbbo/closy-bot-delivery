/** Times of the live alerts, also in docs/arquitectura.md. A test gives shorter ones. */
export const LIVE_TIMES = Symbol('LIVE_TIMES');

export interface LiveTimes {
  /** Wait before connecting to Postgres again. */
  reconnectMs: number;
  /** Time between two questions to Postgres, to know that the connection still carries alerts… */
  checkMs: number;
  /** …and how long it has to answer each one. */
  answerLimitMs: number;
  /** Time between two signs of life for the web. In each one the session is checked again. */
  beatMs: number;
}

export const DEFAULT_LIVE_TIMES: LiveTimes = {
  reconnectMs: 1_000,
  checkMs: 15_000,
  answerLimitMs: 5_000,
  beatMs: 15_000,
};
