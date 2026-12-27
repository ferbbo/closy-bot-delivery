import { setTimeout as sleep } from 'node:timers/promises';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { TURN_POLL_MS } from '../../platform/config/limits.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { TURN_ERROR_PAUSE_MS } from './turn-limits.js';
import { fieldsOf, type Turn, TurnQueue } from './turn-queue.js';
import { TurnRunner } from './turn-runner.js';

/**
 * Looks for conversations that wait for as long as the worker lives. How many turns run at once is
 * up to Postgres, which counts the ones of every worker.
 */
@Injectable()
export class TurnDispatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger: AppLogger;
  private readonly stopping = new AbortController();
  private readonly turns = new Set<Promise<void>>();
  private running = Promise.resolve();

  constructor(
    private readonly queue: TurnQueue,
    private readonly runner: TurnRunner,
    logger: AppLogger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.logger = logger.for(TurnDispatcher.name);
  }

  onApplicationBootstrap(): void {
    // Without a database the process still starts, and it already said so.
    if (this.config.DATABASE_URL) {
      this.running = this.run();
    }
  }

  /** It takes nothing else and ends the turns it has, before the database closes. */
  async onModuleDestroy(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    while (!this.stopping.signal.aborted) {
      const pause = await this.takeOne();
      if (pause > 0) {
        // The end of a turn may leave room for another one.
        await Promise.race([this.wait(pause), ...this.turns]);
      }
    }
    await Promise.all(this.turns);
  }

  /** Returns how long to wait before the next look. It never throws: the loop would end. */
  private async takeOne(): Promise<number> {
    try {
      const turn = await this.queue.claim();
      if (!turn) {
        return TURN_POLL_MS;
      }
      this.start(turn);
      return 0;
    } catch (error) {
      this.logger.error('No se pudo tomar un turno: se intentará de nuevo', {}, error);
      return TURN_ERROR_PAUSE_MS;
    }
  }

  private start(turn: Turn): void {
    const running = this.runner
      .run(turn)
      .catch((error: unknown) => {
        this.logger.error(
          'Un turno quedó sin cerrar hasta que venza su reserva',
          fieldsOf(turn),
          error,
        );
      })
      .finally(() => {
        this.turns.delete(running);
      });
    this.turns.add(running);
  }

  private async wait(milliseconds: number): Promise<void> {
    // It is cut short when the worker stops.
    await sleep(milliseconds, undefined, { signal: this.stopping.signal }).catch(() => undefined);
  }
}
