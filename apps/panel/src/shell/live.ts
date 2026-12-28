import type { LiveEvent } from '../api.js';
import type { PanelLive } from '../panel-context.js';
import { API } from './http.js';

/** The API gives a sign of life every 15 s. After two of them missing, the connection is dead. */
const QUIET_LIMIT_MS = 40_000;

const RETRY_MS = 2_000;

/** Every connection is cut from time to time and comes back at once: that is not worth saying. */
const TELL_AFTER_MS = 5_000;

type Listener = (event: LiveEvent) => void;

/**
 * Keeps the live alerts coming until it is closed. Each time the connection comes back, the API
 * starts with a `resync`, so whatever was missed is read again (T-30).
 */
export function openLive({
  checkSession,
  onConnection,
}: {
  /** The browser does not say why a connection failed. This one does, and may end the session. */
  checkSession: () => Promise<unknown>;
  onConnection: (isLost: boolean) => void;
}): PanelLive & { close: () => void } {
  const listeners = new Set<Listener>();
  let source: EventSource | null = null;
  let isClosed = false;
  let isConnected = false;
  let quiet: number | undefined;
  let retry: number | undefined;
  let telling: number | undefined;

  const tellIfItLasts = () => {
    telling ??= window.setTimeout(() => {
      onConnection(true);
    }, TELL_AFTER_MS);
  };

  const connect = () => {
    source = new EventSource(API + 'live');
    source.onmessage = ({ data }: MessageEvent<string>) => {
      isAlive();
      if (!isConnected) {
        isConnected = true;
        window.clearTimeout(telling);
        telling = undefined;
        onConnection(false);
      }
      const event = JSON.parse(data) as LiveEvent;
      for (const listener of [...listeners]) {
        tell(listener, event);
      }
    };
    source.addEventListener('beat', isAlive);
    source.onerror = reconnect;
    isAlive();
  };

  const isAlive = () => {
    window.clearTimeout(quiet);
    quiet = window.setTimeout(reconnect, QUIET_LIMIT_MS);
  };

  const reconnect = () => {
    source?.close();
    isConnected = false;
    window.clearTimeout(quiet);
    window.clearTimeout(retry);
    tellIfItLasts();
    retry = window.setTimeout(() => {
      checkSession().then(
        () => {
          if (!isClosed) {
            connect();
          }
        },
        () => {
          if (!isClosed) {
            reconnect();
          }
        },
      );
    }, RETRY_MS);
  };

  tellIfItLasts();
  connect();

  return {
    subscribe: (onEvent) => {
      // Its own function: the same listener may subscribe twice.
      const listener: Listener = (event) => {
        onEvent(event);
      };
      listeners.add(listener);
      // Without waiting for the connection: a screen can read even when the alerts do not come.
      queueMicrotask(() => {
        if (listeners.has(listener)) {
          tell(listener, { kind: 'resync' });
        }
      });
      return () => {
        listeners.delete(listener);
      };
    },
    close: () => {
      isClosed = true;
      source?.close();
      for (const timer of [quiet, retry, telling]) {
        window.clearTimeout(timer);
      }
      listeners.clear();
    },
  };
}

/** A screen that fails does not leave the others without their alert. */
function tell(listener: Listener, event: LiveEvent): void {
  try {
    listener(event);
  } catch (error) {
    reportError(error);
  }
}
