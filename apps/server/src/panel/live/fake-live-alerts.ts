import type { PanelAlertSignal } from '../../platform/alerts/panel-alerts.js';
import type { LiveEvent } from '../api/live.js';
import { LiveAlerts } from './live-alerts.js';

type Listener = (event: LiveEvent) => void;

/** Without Postgres: the test says what arrives. */
export class FakeLiveAlerts extends LiveAlerts {
  private readonly listeners = new Map<symbol, { restaurantId: string; onEvent: Listener }>();

  /** How many are listening now. */
  get size(): number {
    return this.listeners.size;
  }

  listen(restaurantId: string, onEvent: Listener): () => void {
    const key = Symbol();
    this.listeners.set(key, { restaurantId, onEvent });
    call(onEvent, { kind: 'resync' });
    return () => {
      this.listeners.delete(key);
    };
  }

  send({ restaurantId, alert }: PanelAlertSignal): void {
    for (const listener of [...this.listeners.values()]) {
      if (listener.restaurantId === restaurantId) {
        call(listener.onEvent, { kind: 'alert', alert });
      }
    }
  }

  /** The connection dropped and came back. */
  reconnect(): void {
    for (const { onEvent } of [...this.listeners.values()]) {
      call(onEvent, { kind: 'resync' });
    }
  }
}

function call(onEvent: Listener, event: LiveEvent): void {
  try {
    onEvent(event);
  } catch {
    // As the contract says: the others still hear it.
  }
}
