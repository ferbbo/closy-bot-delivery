import { setTimeout as sleep } from 'node:timers/promises';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { WATCHDOG_POLL_MS } from '../../platform/config/limits.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { TurnQueue } from './turn-queue.js';

/** Gives back the turns that nobody is going to end, and closes the conversations that ended. */
@Injectable()
export class Watchdog implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger: AppLogger;
  private readonly stopping = new AbortController();
  private running = Promise.resolve();

  constructor(
    private readonly queue: TurnQueue,
    logger: AppLogger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.logger = logger.for(Watchdog.name);
  }

  onApplicationBootstrap(): void {
    if (this.config.DATABASE_URL) {
      this.running = this.run();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    while (!this.stopping.signal.aborted) {
      // Apart: if one of them fails, the other one still does its part.
      await this.untilNoneIsLeft(() => this.queue.releaseExpired());
      await this.untilNoneIsLeft(() => this.queue.closeIdle());
      // It is cut short when the worker stops.
      await sleep(WATCHDOG_POLL_MS, undefined, { signal: this.stopping.signal }).catch(
        () => undefined,
      );
    }
  }

  /** It never throws: the loop would end, and the turns of a dead worker would wait forever. */
  private async untilNoneIsLeft(work: () => Promise<boolean>): Promise<void> {
    try {
      while (!this.stopping.signal.aborted && (await work()));
    } catch (error) {
      this.logger.error('El vigilante no pudo terminar: se intentará de nuevo', {}, error);
    }
  }
}
