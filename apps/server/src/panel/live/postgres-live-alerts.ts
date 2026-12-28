import { setTimeout as sleep } from 'node:timers/promises';

import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';

import {
  PANEL_ALERTS_CHANNEL,
  type PanelAlertSignal,
  panelAlertSignalSchema,
} from '../../platform/alerts/panel-alerts.js';
import { DATABASE_CONNECTION_LIMIT_MS } from '../../platform/config/limits.js';
import type { AppLogger } from '../../platform/logging/app-logger.js';
import type { LiveEvent } from '../api/live.js';
import { LiveAlerts } from './live-alerts.js';
import type { LiveTimes } from './live-times.js';

interface Listener {
  restaurantId: string;
  onEvent: (event: LiveEvent) => void;
}

/**
 * One connection of its own, always listening: `LISTEN` does not survive the pool of Prisma. It
 * reads no table, so it needs no restaurant; the signal says whose it is.
 */
export class PostgresLiveAlerts
  extends LiveAlerts
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger: AppLogger;
  private readonly listeners = new Set<Listener>();
  private readonly stopping = new AbortController();
  private readonly stopped = new Promise<void>((resolve) => {
    this.stopping.signal.addEventListener('abort', () => {
      resolve();
    });
  });
  private running = Promise.resolve();
  /** Whether everything published from now on arrives. */
  private isListening = false;
  /** So that an outage is one line in the logs, and not one for each attempt. */
  private isDown = false;

  constructor(
    private readonly url: string | undefined,
    logger: AppLogger,
    private readonly times: Omit<LiveTimes, 'beatMs'>,
  ) {
    super();
    this.logger = logger.for(PostgresLiveAlerts.name);
  }

  onApplicationBootstrap(): void {
    // Without a database the process still starts, and it already said so.
    if (this.url !== undefined) {
      this.running = this.run(this.url);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  listen(restaurantId: string, onEvent: (event: LiveEvent) => void): () => void {
    const listener: Listener = { restaurantId, onEvent };
    this.listeners.add(listener);
    if (this.isListening) {
      this.tell(listener, { kind: 'resync' });
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async run(url: string): Promise<void> {
    while (!this.stopping.signal.aborted) {
      try {
        await this.listenUntilItDrops(url);
      } catch (error) {
        if (!this.isDown) {
          this.logger.error('Se perdió la conexión de las alertas: se intenta de nuevo', {}, error);
        }
        this.isDown = true;
      } finally {
        this.isListening = false;
      }
      await this.wait(this.times.reconnectMs);
    }
  }

  /** It only returns when the process stops: anything else that ends the connection is an error. */
  private async listenUntilItDrops(url: string): Promise<void> {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: DATABASE_CONNECTION_LIMIT_MS,
      query_timeout: this.times.answerLimitMs,
      application_name: 'closy-live-alerts',
    });
    const dropped = new Promise<never>((_resolve, reject) => {
      client.on('error', reject);
      client.on('end', () => {
        reject(new Error('Postgres cerró la conexión'));
      });
    });
    // Whoever is waiting hears it. If nobody is, it must not end the process.
    dropped.catch(() => undefined);
    client.on('notification', ({ payload }) => {
      this.receive(payload);
    });
    let checks: NodeJS.Timeout | undefined;
    try {
      await client.connect();
      await client.query(`LISTEN ${PANEL_ALERTS_CHANNEL}`);
      this.isListening = true;
      if (this.isDown) {
        this.logger.info('Volvió la conexión de las alertas');
        this.isDown = false;
      }
      this.resyncEveryone();
      // A connection that died without a word would lose every alert, and nobody would know.
      const silent = new Promise<never>((_resolve, reject) => {
        checks = setInterval(() => {
          client.query('SELECT 1').catch(reject);
        }, this.times.checkMs);
      });
      await Promise.race([dropped, silent, this.stopped]);
    } finally {
      clearInterval(checks);
      await client.end().catch(() => undefined);
    }
  }

  private receive(payload: string | undefined): void {
    if (!this.isListening) {
      // It came before the first `resync`, which makes everyone read it.
      return;
    }
    const signal = readSignal(payload);
    if (!signal) {
      // The other process may already run a newer version, with alerts that this one does not know.
      this.logger.warn('Llegó una alerta que no se entiende: el panel vuelve a leer todo');
      this.resyncEveryone();
      return;
    }
    for (const listener of [...this.listeners]) {
      if (listener.restaurantId === signal.restaurantId) {
        this.tell(listener, { kind: 'alert', alert: signal.alert });
      }
    }
  }

  private resyncEveryone(): void {
    for (const listener of [...this.listeners]) {
      this.tell(listener, { kind: 'resync' });
    }
  }

  private tell({ onEvent }: Listener, event: LiveEvent): void {
    try {
      onEvent(event);
    } catch (error) {
      this.logger.error('Una pantalla no pudo recibir una alerta', {}, error);
    }
  }

  private async wait(milliseconds: number): Promise<void> {
    // It is cut short when the process stops.
    await sleep(milliseconds, undefined, { signal: this.stopping.signal }).catch(() => undefined);
  }
}

function readSignal(payload: string | undefined): PanelAlertSignal | undefined {
  try {
    return panelAlertSignalSchema.safeParse(JSON.parse(payload ?? '')).data;
  } catch {
    return undefined;
  }
}
