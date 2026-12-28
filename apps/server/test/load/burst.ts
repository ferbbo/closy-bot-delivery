import { setTimeout as sleep } from 'node:timers/promises';

import { ApiModule } from '../../src/api.module.js';
import { Decider } from '../../src/platform/ai/decider.js';
import { InjectionGuard } from '../../src/platform/ai/injection-guard.js';
import { LanguageModel } from '../../src/platform/ai/language-model.js';
import { Transcriber } from '../../src/platform/ai/transcriber.js';
import { SystemClock } from '../../src/platform/clock/clock.js';
import { WhatsAppClient } from '../../src/platform/whatsapp/whatsapp-client.js';
import { WorkerModule } from '../../src/worker.module.js';
import { type Step, together, use, write } from '../conversations/support/scripted-model.js';
import {
  CONFIG,
  deliverWebhook,
  openRestaurant,
  type Place,
  startProcess,
} from '../conversations/support/stage.js';
import { newPhone } from '../integration/orchestrator/turn-fixtures.js';
import { createTestDatabase, type TestDatabase } from '../integration/support/test-database.js';
import { deliveryStatus, inboundMessage, type Webhook } from '../support/meta/webhooks.js';
import { recordingLogger } from '../support/recording-logger.js';
import { repeatableRandom, slowServices } from './slow-services.js';

const MINUTE_MS = 60_000;
/** A customer reads the answer before writing again. */
const READING_MS = 5_000;
/** Between two messages of the same turn: less than the wait for more messages. */
const TYPING_MS = 1_000;
/** One of every so many customers begins with a voice note. */
const VOICE_NOTE_EVERY = 4;
/** What Meta waits to repeat a webhook that was not accepted, and when this test gives up. */
const WEBHOOK_REPEAT_MS = 1_000;
const WEBHOOK_REPEATS = 10;
/** When the burst ends, the last turns still have to be answered. */
const LAST_ANSWERS_MS = 60_000;
/** A second answer to the same turn would arrive in this time. */
const QUIET_MS = 3_000;
/** The connections of the two processes, apart from the ones of this test. */
const APPLICATION_NAME = 'closy-load';

const QUESTION = 'Hola, ¿tienen papas?';

/** What a customer writes in each of their turns, until they have an order. */
const TURNS = [
  [QUESTION],
  ['Unas papas para la Calle 1 # 2-3', 'Es en La Candelaria, y pago en efectivo'],
  ['Sí, confirmo'],
];

/** What the model does in each one: six calls in three turns, the average of docs/producto.md. */
const scripts = ({ id }: Place): [said: string, script: Step[]][] => [
  [QUESTION, [use('buscar_producto', { query: 'papas' }), write('Sí, a $8.000. ¿Te provocan?')]],
  [
    'pago en efectivo',
    [
      use('modificar_carrito', { change: { action: 'add', productId: id.fries, quantity: 1 } }),
      together(
        use('fijar_entrega', { address: 'Calle 1 # 2-3', neighborhood: 'La Candelaria' }),
        use('fijar_pago', { paymentMethod: 'cash' }),
        use('resumen_pedido'),
      ),
      write('¿Lo confirmas?'),
    ],
  ],
  ['Sí, confirmo', [use('confirmar_pedido')]],
];

interface Diner {
  phone: string;
  hasVoice: boolean;
  /** One for each turn that they started. */
  waits: { since: number; answeredAt: number | null }[];
  answers: string[];
}

export interface BurstReport {
  turns: number;
  minutes: number;
  /** Answers that never arrived, and the ones that nobody was waiting for. */
  unanswered: number;
  unexpected: number;
  /** From the last message of the customer until Meta accepts the answer. */
  waitsMs: number[];
  modelCallsPerMinute: number;
  webhookMs: number[];
  webhooksRepeated: number;
  /** Since the customer began to wait for a turn that has not started. */
  oldestPendingMs: number;
  turnsAtOnce: number;
  connections: number;
  connectionsLimit: number;
  failedMessages: number;
  /** Customers who confirmed, and the ones with exactly one confirmed order and its ticket. */
  confirmations: number;
  orders: number;
  /** Everything that the two processes warned about. */
  complaints: string[];
}

/**
 * So many turns a minute at random moments, on the two processes with their own clock and
 * dispatchers. A turn starts at its moment even if the ones before were not answered: a slow
 * system does not make its own load lighter.
 */
export async function runBurst({
  turnsPerMinute,
  minutes,
}: {
  turnsPerMinute: number;
  minutes: number;
}): Promise<BurstReport> {
  const db = await createTestDatabase();
  // The last thing that was opened is closed first, also if the burst fails halfway.
  const closing: (() => Promise<unknown>)[] = [() => db.drop()];
  try {
    return await burstOn(db, { turnsPerMinute, minutes }, closing);
  } finally {
    for (const close of closing.reverse()) {
      await close();
    }
  }
}

async function burstOn(
  db: TestDatabase,
  { turnsPerMinute, minutes }: { turnsPerMinute: number; minutes: number },
  closing: (() => Promise<unknown>)[],
): Promise<BurstReport> {
  const random = repeatableRandom(2_026);
  const clock = new SystemClock();
  const place = await openRestaurant(db);
  const { logger, records } = recordingLogger();
  const playbook = scripts(place);
  const services = slowServices(
    random,
    (said) => playbook.find(([text]) => said.includes(text))?.[1] ?? [],
  );
  services.transcriber.fake.transcriptions.answerNext(
    ...Array.from({ length: turnsPerMinute * minutes }, () => ({ text: QUESTION })),
  );
  const url = new URL(db.appUrl);
  url.searchParams.set('application_name', APPLICATION_NAME);
  const appUrl = url.toString();
  const start = (process: typeof ApiModule | typeof WorkerModule) =>
    startProcess(process, {
      config: { ...CONFIG, DATABASE_URL: appUrl },
      ...{ clock, logger, appUrl },
      services: [
        [LanguageModel, services.model],
        [InjectionGuard, services.injectionGuard],
        [Decider, services.decider],
        [Transcriber, services.transcriber],
        [WhatsAppClient, services.whatsapp],
      ],
    });
  const api = await start(ApiModule);
  closing.push(() => api.close());
  const worker = await start(WorkerModule);
  closing.push(() => worker.close());
  // They say that the services are not configured, and it is true.
  records.length = 0;

  const webhookUrl = `${await api.getUrl()}/webhooks/whatsapp`;
  const webhookMs: number[] = [];
  let webhooksRepeated = 0;
  /** Meta insists. If it is never accepted, that turn has no answer. */
  const receive = async (webhook: Webhook) => {
    for (let repeats = 0; repeats <= WEBHOOK_REPEATS; repeats += 1) {
      const startedAt = performance.now();
      // Without an answer, Meta insists too.
      const status = await deliverWebhook(webhookUrl, webhook).catch(() => null);
      webhookMs.push(performance.now() - startedAt);
      if (status === 200) {
        return;
      }
      webhooksRepeated += 1;
      await sleep(WEBHOOK_REPEAT_MS);
    }
  };

  const diners = new Map<string, Diner>();
  const background = new Set<Promise<void>>();
  const inBackground = (work: Promise<void>) => {
    const tracked = work.finally(() => background.delete(tracked));
    background.add(tracked);
  };
  const { phoneNumberId } = place;

  services.whatsapp.onSent = ({ to, text, messageId }) => {
    const diner = diners.get(to);
    diner?.answers.push(text);
    const wait = diner?.waits.at(-1);
    if (wait) {
      wait.answeredAt ??= performance.now();
    }
    inBackground(
      (async () => {
        for (const status of ['sent', 'delivered', 'read'] as const) {
          await sleep(300 + random() * 700);
          await receive(deliveryStatus({ messageId, status, to, at: clock.now(), phoneNumberId }));
        }
      })(),
    );
  };

  /** The one who has waited the longest to write again, or somebody new. */
  const nextDiner = (): Diner => {
    const ready = [...diners.values()]
      .filter(({ waits }) => waits.length < TURNS.length)
      .map((diner) => ({ diner, answeredAt: diner.waits.at(-1)?.answeredAt ?? Infinity }))
      .filter(({ answeredAt }) => answeredAt + READING_MS <= performance.now())
      .sort((one, other) => one.answeredAt - other.answeredAt)[0];
    if (ready) {
      return ready.diner;
    }
    const hasVoice = diners.size % VOICE_NOTE_EVERY === 0;
    const diner: Diner = { phone: newPhone(), hasVoice, waits: [], answers: [] };
    diners.set(diner.phone, diner);
    return diner;
  };

  const startTurn = async (diner: Diner) => {
    const turn = diner.waits.length;
    const wait: Diner['waits'][number] = { since: performance.now(), answeredAt: null };
    diner.waits.push(wait);
    for (const [index, body] of (TURNS[turn] ?? []).entries()) {
      await sleep(index === 0 ? 0 : TYPING_MS);
      wait.since = performance.now();
      const content =
        turn === 0 && diner.hasVoice
          ? { type: 'audio', audio: { id: `media-${diner.phone}` } }
          : { type: 'text', text: { body } };
      await receive(inboundMessage({ from: diner.phone, at: clock.now(), phoneNumberId, content }));
    }
  };

  const watch = watchDatabase(db);
  // If it failed, whoever asks for what it saw has the error: the rest is closed anyway.
  closing.push(() => watch.stop().catch(() => undefined));
  const moments = Array.from({ length: minutes }, (_, minute) =>
    Array.from({ length: turnsPerMinute }, () => (minute + random()) * MINUTE_MS),
  )
    .flat()
    .sort((one, other) => one - other);
  const startedAt = performance.now();
  for (const moment of moments) {
    await sleep(Math.max(0, startedAt + moment - performance.now()));
    inBackground(startTurn(nextDiner()));
  }
  const waits = () => [...diners.values()].flatMap((diner) => diner.waits);
  const limit = performance.now() + LAST_ANSWERS_MS;
  while (waits().some(({ answeredAt }) => answeredAt === null) && performance.now() < limit) {
    await sleep(100);
  }
  const elapsedMs = Math.max(...waits().map((wait) => wait.answeredAt ?? limit)) - startedAt;
  await sleep(QUIET_MS);
  await Promise.all(background);
  const seen = await watch.stop();

  const everyone = [...diners.values()];
  const answered = waits().flatMap(({ since, answeredAt }) =>
    answeredAt === null ? [] : [answeredAt - since],
  );
  const answers = everyone.reduce((total, diner) => total + diner.answers.length, 0);
  return {
    turns: moments.length,
    minutes,
    unanswered: moments.length - answered.length,
    unexpected: answers - answered.length,
    waitsMs: answered,
    modelCallsPerMinute: services.model.calls / (elapsedMs / MINUTE_MS),
    webhookMs,
    webhooksRepeated,
    ...seen,
    ...(await whatWasStored(db)),
    confirmations: everyone.filter(({ waits: { length } }) => length === TURNS.length).length,
    complaints: records
      .filter(({ level }) => level === 'warn' || level === 'error')
      .map(({ message }) => message),
  };
}

/** Looks once a second at what docs/arquitectura.md asks to watch. */
function watchDatabase(db: TestDatabase) {
  const most = { oldestPendingMs: 0, turnsAtOnce: 0, connections: 0, connectionsLimit: 0 };
  const stopping = new AbortController();
  const look = async () => {
    const { rows } = await db.owner.query<typeof most>(
      `SELECT
         COALESCE(EXTRACT(EPOCH FROM max(now() - turn_pending_since)) * 1000, 0)::int
           AS "oldestPendingMs",
         count(turn_lease_id)::int AS "turnsAtOnce",
         (SELECT count(*)::int FROM pg_stat_activity WHERE application_name = $1) AS connections,
         current_setting('max_connections')::int AS "connectionsLimit"
       FROM conversations`,
      [APPLICATION_NAME],
    );
    for (const [key, value] of Object.entries(rows[0] ?? {}) as [keyof typeof most, number][]) {
      most[key] = Math.max(most[key], value);
    }
  };
  const running = (async () => {
    while (!stopping.signal.aborted) {
      await look();
      await sleep(1_000, undefined, { signal: stopping.signal }).catch(() => undefined);
    }
  })();
  // Whoever stops it finds out. Until then, nobody is waiting for it.
  running.catch(() => undefined);
  return {
    stop: async () => {
      stopping.abort();
      await running;
      return most;
    },
  };
}

async function whatWasStored(db: TestDatabase) {
  const { rows } = await db.owner.query<{ failedMessages: number; orders: number }>(
    `SELECT
       (SELECT count(*)::int FROM outbox_messages WHERE status = 'failed') AS "failedMessages",
       (SELECT count(*)::int FROM (
          SELECT o.customer_id FROM orders o LEFT JOIN kitchen_tickets t ON t.order_id = o.id
          GROUP BY o.customer_id
          HAVING count(*) = 1 AND count(t.id) = 1 AND bool_and(o.status = 'confirmed')
        ) AS complete) AS orders`,
  );
  return rows[0] ?? { failedMessages: NaN, orders: NaN };
}
