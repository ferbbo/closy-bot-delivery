import { setTimeout as sleep } from 'node:timers/promises';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import {
  OUTBOX_ERROR_PAUSE_MS,
  OUTBOX_PARALLEL_SENDS,
  OUTBOX_POLL_MS,
} from '../../platform/config/limits.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { type ClaimedMessage, OutboxQueue } from './outbox-queue.js';
import { OutboxSender } from './outbox-sender.js';

/** Looks at the queue for as long as the worker lives, and sends several messages at once. */
@Injectable()
export class OutboxDispatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger: AppLogger;
  private readonly stopping = new AbortController();
  private readonly sending = new Set<Promise<void>>();
  private running = Promise.resolve();

  constructor(
    private readonly queue: OutboxQueue,
    private readonly sender: OutboxSender,
    logger: AppLogger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.logger = logger.for(OutboxDispatcher.name);
  }

  onApplicationBootstrap(): void {
    // Without a database the process still starts, and it already said so.
    if (this.config.DATABASE_URL) {
      this.running = this.run();
    }
  }

  /** It takes nothing else and ends what it has, before the database closes. */
  async onModuleDestroy(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  private async run(): Promise<void> {
    while (!this.stopping.signal.aborted) {
      if (this.sending.size >= OUTBOX_PARALLEL_SENDS) {
        await Promise.race(this.sending);
        continue;
      }
      const pause = await this.takeOne();
      if (pause > 0) {
        // The end of a send may free the next message of its conversation.
        await Promise.race([this.wait(pause), ...this.sending]);
      }
    }
    await Promise.all(this.sending);
  }

  /** Returns how long to wait before the next look. It never throws: the loop would end. */
  private async takeOne(): Promise<number> {
    try {
      const message = await this.queue.claim();
      if (!message) {
        return OUTBOX_POLL_MS;
      }
      this.send(message);
      return 0;
    } catch (error) {
      this.logger.error('No se pudo leer el outbox: se intentará de nuevo', {}, error);
      return OUTBOX_ERROR_PAUSE_MS;
    }
  }

  private send(message: ClaimedMessage): void {
    const sending = this.sender
      .deliver(message)
      .catch((error: unknown) => {
        this.logger.error(
          'No se pudo terminar un envío: se intentará al vencer su reserva',
          {
            restaurant_id: message.restaurantId,
            conversation_id: message.conversationId,
            outbox_message_id: message.outboxMessageId,
            attempt: message.attempt,
          },
          error,
        );
      })
      .finally(() => {
        this.sending.delete(sending);
      });
    this.sending.add(sending);
  }

  private async wait(milliseconds: number): Promise<void> {
    // It is cut short when the worker stops.
    await sleep(milliseconds, undefined, { signal: this.stopping.signal }).catch(() => undefined);
  }
}
