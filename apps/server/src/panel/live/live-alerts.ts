import type { LiveEvent } from '../api/live.js';

/** The alerts of `PanelAlerts`, published by any of the two processes, as they reach the `api`. */
export abstract class LiveAlerts {
  /**
   * Calls the listener with every event of that restaurant, until the returned function is called.
   *
   * The first one is always `resync`, once nothing published from then on can be lost, and it may
   * come before this returns. If the connection to Postgres drops, there is another `resync` when
   * it comes back. A listener that fails does not affect the others.
   */
  abstract listen(restaurantId: string, onEvent: (event: LiveEvent) => void): () => void;
}
