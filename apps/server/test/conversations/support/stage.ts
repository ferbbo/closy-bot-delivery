import { randomUUID } from 'node:crypto';

import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import { ApiModule } from '../../../src/api.module.js';
import { Escalation } from '../../../src/modules/escalation/escalation.js';
import { TurnQueue } from '../../../src/modules/orchestrator/turn-queue.js';
import { TurnRunner } from '../../../src/modules/orchestrator/turn-runner.js';
import { Orders } from '../../../src/modules/orders/orders.js';
import { Payments } from '../../../src/modules/orders/payments.js';
import { Outbox } from '../../../src/modules/outbox/outbox.js';
import { OutboxQueue } from '../../../src/modules/outbox/outbox-queue.js';
import { OutboxSender } from '../../../src/modules/outbox/outbox-sender.js';
import { Decider, type Likelihood } from '../../../src/platform/ai/decider.js';
import { FakeInjectionGuard, FakeTranscriber } from '../../../src/platform/ai/fake-ai.js';
import { InjectionGuard, type InjectionRequest } from '../../../src/platform/ai/injection-guard.js';
import { LanguageModel } from '../../../src/platform/ai/language-model.js';
import { Transcriber } from '../../../src/platform/ai/transcriber.js';
import type { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { AppConfig } from '../../../src/platform/config/app-config.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { DatabaseModule } from '../../../src/platform/database/database.module.js';
import type { OrderStatus } from '../../../src/platform/database/generated/enums.js';
import type { ExternalResult } from '../../../src/platform/external/external-result.js';
import type { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { PlatformModule } from '../../../src/platform/platform.module.js';
import { configureHttp, HTTP_OPTIONS } from '../../../src/platform/process/http-app.js';
import { FakeWhatsAppClient } from '../../../src/platform/whatsapp/fake-whatsapp-client.js';
import { WhatsAppClient } from '../../../src/platform/whatsapp/whatsapp-client.js';
import { WorkerModule } from '../../../src/worker.module.js';
import { loadCatalog } from '../../integration/support/catalog.js';
import {
  configureRestaurant,
  createRestaurant,
  type RestaurantSettings,
} from '../../integration/support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../../integration/support/test-database.js';
import { type ExampleCatalog, exampleCatalog } from '../../support/contracts/example-catalog.js';
import { signWebhook, type Webhook } from '../../support/meta/webhooks.js';
import { recordingLogger } from '../../support/recording-logger.js';
import { modelsForConversations, type TurnModels } from './models.js';
import { ScriptedModel } from './scripted-model.js';

const APP_SECRET = 'app-secret-value';

/** Without `DATABASE_URL` nothing runs on its own: each test says when a turn runs. */
export const CONFIG: AppConfig = {
  NODE_ENV: 'test',
  PORT: 3000,
  LOG_LEVEL: 'debug',
  WHATSAPP_APP_SECRET: APP_SECRET,
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token-value',
};

/** What is prepared always begins the same: the real one could stop it before the script. */
class GuardWhenReal extends InjectionGuard {
  private readonly unsuspecting = new FakeInjectionGuard();

  constructor(
    private readonly model: ScriptedModel,
    private readonly guard: InjectionGuard,
  ) {
    super();
  }

  assess(request: InjectionRequest): Promise<ExternalResult<Likelihood>> {
    return (this.model.isPlaying ? this.unsuspecting : this.guard).assess(request);
  }
}

/** A restaurant with the example menu, open at every hour. */
export interface Place {
  restaurantId: string;
  phoneNumberId: string;
  staffUserId: string;
  id: ExampleCatalog['id'];
}

export async function openRestaurant(
  db: TestDatabase,
  settings: Partial<RestaurantSettings> = {},
): Promise<Place> {
  const restaurant = await createRestaurant(db.owner);
  const { id, data } = exampleCatalog();
  await configureRestaurant(db.owner, restaurant.restaurantId, {
    paymentMethods: ['cash', 'nequi', 'transfer'],
    ...settings,
  });
  await loadCatalog(db, restaurant.restaurantId, data);
  return { ...restaurant, id };
}

/** One of the two processes, inside the test and with its own connections. */
export async function startProcess(
  process: Type,
  {
    config,
    clock,
    logger,
    appUrl,
    services,
  }: {
    config: AppConfig;
    clock: Clock;
    logger: AppLogger;
    appUrl: string;
    /** What takes the place of each service that is outside. */
    services: [token: abstract new (...args: never[]) => unknown, instead: unknown][];
  },
): Promise<NestExpressApplication> {
  const builder = Test.createTestingModule({
    imports: [
      PlatformModule.with({ config, clock, logger }),
      DatabaseModule.forUrl(appUrl),
      process,
    ],
  });
  for (const [token, instead] of services) {
    builder.overrideProvider(token).useValue(instead);
  }
  const module = await builder.compile();
  const app = module.createNestApplication<NestExpressApplication>({
    ...HTTP_OPTIONS,
    logger: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  return app;
}

/** As Meta sends it, to an `api` with the configuration of the tests. Returns the status. */
export async function deliverWebhook(url: string, webhook: Webhook): Promise<number> {
  const body = JSON.stringify(webhook);
  const { status } = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': signWebhook(body, APP_SECRET),
    },
    body,
  });
  return status;
}

/**
 * The modules of the two processes, one in front of the other, on a real Postgres. Only
 * what is outside is not real: Meta, the transcriber, the bucket and, usually, the models.
 */
export class Stage {
  private constructor(
    readonly db: TestDatabase,
    readonly clock: FakeClock,
    private readonly api: NestExpressApplication,
    private readonly worker: NestExpressApplication,
    private readonly url: string,
    readonly model: ScriptedModel,
    readonly decider: Decider,
    readonly transcriber: FakeTranscriber,
    readonly whatsapp: FakeWhatsAppClient,
    readonly records: object[],
  ) {}

  /** Without models, the ones of `pnpm test:conversations` or of its real variant. */
  static async open(given?: TurnModels): Promise<Stage> {
    const clock = new FakeClock('2026-12-28T00:30:00Z');
    const { logger, records } = recordingLogger();
    // Before the database: if a model is missing, there is nothing to close.
    const models = given ?? modelsForConversations(logger);
    const db = await createTestDatabase();
    const model = new ScriptedModel(models.model);
    const transcriber = new FakeTranscriber();
    const start = (process: Type) =>
      startProcess(process, {
        ...{ config: CONFIG, clock, logger, appUrl: db.appUrl },
        services: [
          [LanguageModel, model],
          [Decider, models.decider],
          [InjectionGuard, new GuardWhenReal(model, models.injectionGuard)],
          [Transcriber, transcriber],
        ],
      });
    const api = await start(ApiModule);
    const worker = await start(WorkerModule);
    const whatsapp = worker.get(WhatsAppClient, { strict: false });
    if (!(whatsapp instanceof FakeWhatsAppClient)) {
      throw new Error('Las conversaciones no le escriben a nadie');
    }
    const url = `${await api.getUrl()}/webhooks/whatsapp`;
    const { decider } = models;
    return new Stage(db, clock, api, worker, url, model, decider, transcriber, whatsapp, records);
  }

  async close(): Promise<void> {
    await Promise.all([this.api.close(), this.worker.close()]);
    await this.db.drop();
  }

  openRestaurant(settings?: Partial<RestaurantSettings>): Promise<Place> {
    return openRestaurant(this.db, settings);
  }

  /** Returns the status of the answer. */
  receive(webhook: Webhook): Promise<number> {
    return deliverWebhook(this.url, webhook);
  }

  /** Everything that is ready now: the turns first, and then what is waiting to be sent. */
  async work(): Promise<void> {
    const turns = this.worker.get(TurnQueue, { strict: false });
    const runner = this.worker.get(TurnRunner, { strict: false });
    for (let turn = await turns.claim(); turn; turn = await turns.claim()) {
      await runner.run(turn);
    }
    const outbox = this.worker.get(OutboxQueue, { strict: false });
    const sender = this.worker.get(OutboxSender, { strict: false });
    for (let message = await outbox.claim(); message; message = await outbox.claim()) {
      await sender.deliver(message);
    }
  }

  /** Of the watchdog: false if no turn had its lease expired. */
  releaseExpired(): Promise<boolean> {
    return this.worker.get(TurnQueue, { strict: false }).releaseExpired();
  }

  /** What somebody does in the panel, until lot 4 brings its screens. */
  panel({ restaurantId, staffUserId }: Place) {
    const by = { kind: 'staff', staffUserId } as const;
    const run = <T>(work: (context: RestaurantContext) => Promise<T>) =>
      this.db.database.withRestaurant(restaurantId, work);
    const get = <T>(token: abstract new (...args: never[]) => T): T =>
      this.api.get(token, { strict: false });
    return {
      move: (
        orderId: string,
        to: Extract<OrderStatus, 'confirmed' | 'preparing' | 'on_the_way' | 'delivered'>,
      ) => run((context) => get(Orders).transition(context, { orderId, by, to })),
      stop: (orderId: string, to: 'cancelled' | 'rejected', reason: string) =>
        run((context) => get(Orders).transition(context, { orderId, by, to, reason })),
      markPaid: (orderId: string) =>
        run((context) =>
          get(Payments).markPaid(context, { orderId, paidWith: 'transfer', staffUserId }),
        ),
      take: (conversationId: string) =>
        run((context) => get(Escalation).take(context, { conversationId, staffUserId })),
      release: (conversationId: string) =>
        run((context) => get(Escalation).release(context, { conversationId, staffUserId })),
      write: (conversationId: string, text: string) =>
        run((context) =>
          get(Outbox).enqueue(context, {
            conversationId,
            text,
            origin: { kind: 'staff', staffUserId, clickId: randomUUID() },
          }),
        ),
    };
  }
}
