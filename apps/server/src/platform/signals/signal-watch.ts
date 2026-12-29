import { setTimeout as sleep } from 'node:timers/promises';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { CallTally } from '../ai/call-tally.js';
import { Clock } from '../clock/clock.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { OPS_NOTICE_LIMIT_MS, SIGNALS_POLL_MS, WEEKLY_SIGNALS_POLL_MS } from '../config/limits.js';
import { Database } from '../database/database.js';
import { AppLogger } from '../logging/app-logger.js';
import { OpsChannel } from './ops-channel.js';
import { type Notice, SignalJudge } from './signal-judge.js';
import { type Readings, SIGNAL_RULES } from './signals.js';

const TITLES: Record<Notice['kind'], string> = {
  started: '🔴 Closy Delivery',
  continues: '🔴 Closy Delivery, sigue',
  ended: '🟢 Closy Delivery, ya pasó',
};

/** Measures what docs/arquitectura.md asks to watch and tells a person. Only the worker has it. */
@Injectable()
export class SignalWatch implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger: AppLogger;
  private readonly judge = new SignalJudge();
  private readonly stopping = new AbortController();
  private running = Promise.resolve();
  private weeklyReadAt = -Infinity;

  constructor(
    private readonly database: Database,
    private readonly tally: CallTally,
    private readonly channel: OpsChannel,
    private readonly clock: Clock,
    logger: AppLogger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.logger = logger.for(SignalWatch.name);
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

  /** One look at everything. It never throws: the loop would end, and nobody would know. */
  async look(): Promise<void> {
    const readings = { ...(await this.readDatabase()), model_errors: this.tally.failedShare() };
    for (const notice of this.judge.judge(readings, this.clock.now())) {
      await this.tell(notice);
    }
  }

  private async run(): Promise<void> {
    while (!this.stopping.signal.aborted) {
      // It is cut short when the worker stops.
      await sleep(SIGNALS_POLL_MS, undefined, { signal: this.stopping.signal }).then(
        () => this.look(),
        () => undefined,
      );
    }
  }

  private async readDatabase(): Promise<Readings> {
    const now = this.clock.now();
    try {
      const readings: Readings = {
        ...(await this.database.readSignals(now)),
        database_unreachable: 0,
      };
      if (now.getTime() - this.weeklyReadAt >= WEEKLY_SIGNALS_POLL_MS) {
        Object.assign(readings, await this.database.readWeeklySignals(now));
        this.weeklyReadAt = now.getTime();
      }
      return readings;
    } catch (error) {
      this.logger.error('No se pudieron medir las señales', {}, error);
      return { database_unreachable: 1 };
    }
  }

  private async tell(notice: Notice): Promise<void> {
    const { signal, kind, value } = notice;
    const fields = { signal, status: kind, value };
    if (kind === 'ended') {
      this.logger.info('Una señal volvió a la normalidad', fields);
    } else {
      this.logger.error('Una señal pasó su límite', fields);
    }
    const { describe, ended } = SIGNAL_RULES[signal];
    const detail = kind === 'ended' ? ended : describe(value);
    const result = await this.channel.send({
      text: `${TITLES[kind]}: ${detail}.`,
      timeoutMs: OPS_NOTICE_LIMIT_MS,
    });
    if (result.ok) {
      this.judge.delivered(notice, this.clock.now());
    } else {
      this.logger.error('No salió un aviso de operación: se intentará de nuevo', {
        signal,
        reason: result.failure.reason,
      });
    }
  }
}
