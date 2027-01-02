import { randomUUID } from 'node:crypto';

import { FakeAgent } from '../../../src/modules/agent/fake-agent.js';
import { FakeTurnEffects } from '../../../src/modules/agent/fake-turn-effects.js';
import { PostgresCarts } from '../../../src/modules/cart/postgres-carts.js';
import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { PostgresEscalation } from '../../../src/modules/escalation/postgres-escalation.js';
import { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import { FakeInboundMedia } from '../../../src/modules/orchestrator/media/fake-inbound-media.js';
import { TurnCloser } from '../../../src/modules/orchestrator/turn-closer.js';
import { type Turn, TurnQueue } from '../../../src/modules/orchestrator/turn-queue.js';
import { TurnReader } from '../../../src/modules/orchestrator/turn-reader.js';
import { TurnRunner } from '../../../src/modules/orchestrator/turn-runner.js';
import { PostgresOrders } from '../../../src/modules/orders/postgres-orders.js';
import { PostgresPayments } from '../../../src/modules/orders/postgres-payments.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { MessageInbox } from '../../../src/modules/webhook/message-inbox.js';
import type { InboundMessage } from '../../../src/modules/webhook/webhook-payload.js';
import { FakeInjectionGuard } from '../../../src/platform/ai/fake-ai.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { Clock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { OrderStatus } from '../../../src/platform/database/generated/enums.js';
import { recordingLogger } from '../../support/recording-logger.js';
import { createDraft, createMenu } from '../orders/order-fixtures.js';
import { setOpeningHours } from '../support/catalog.js';
import { createRestaurant } from '../support/fixtures.js';
import type { TestDatabase } from '../support/test-database.js';

/** Sunday at 7:30 p. m. in Bogota. */
export const NOW = '2026-12-28T00:30:00Z';

const ALWAYS_OPEN = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: '00:00', close: '00:00' }));

let lastPhone = 573_300_000_000;
export const newPhone = () => (lastPhone += 1).toString();

export interface StoredConversation {
  id: string;
  mode: string;
  reason: string | null;
  pendingSince: Date | null;
  readyAt: Date | null;
  leaseId: string | null;
  leaseExpiresAt: Date | null;
  attempts: number;
  turnCount: number;
  tokenCount: number;
  stalledTurns: number;
  closedAt: Date | null;
}

/** The orchestrator on Postgres, with everything real but the agent, the files and the models. */
export function createOrchestrator(db: TestDatabase, clock: Clock) {
  const { logger, records } = recordingLogger();
  const alerts = new FakePanelAlerts();
  const kitchen = new FakeKitchen(alerts);
  const outbox = new PostgresOutbox(alerts, clock);
  const escalation = new PostgresEscalation(outbox, alerts, clock, logger);
  const orders = new PostgresOrders(kitchen, outbox, alerts, clock, logger);
  const payments = new PostgresPayments(orders, outbox, alerts, clock, logger);
  const catalog = new PostgresCatalog(clock);
  const carts = new PostgresCarts(catalog, orders, clock);
  const agent = new FakeAgent();
  const effects = new FakeTurnEffects({ orders, carts });
  const media = new FakeInboundMedia();
  const injections = new FakeInjectionGuard();
  const queue = new TurnQueue(db.database, escalation, clock, logger);
  const reader = new TurnReader(db.database, escalation, catalog, orders, clock);
  const closer = new TurnCloser(db.database, effects, payments, escalation, outbox, clock);
  const runner = new TurnRunner(queue, reader, closer, media, injections, agent, clock, logger);
  return {
    ...{ alerts, kitchen, outbox, escalation, orders, payments, carts },
    ...{ agent, effects, media, injections, queue, closer, runner, logger, records },
  };
}

export type Orchestrator = ReturnType<typeof createOrchestrator>;

/** Open at every hour. */
export async function createOpenRestaurant(
  db: TestDatabase,
  options?: Parameters<typeof createRestaurant>[1],
) {
  const restaurant = await createRestaurant(db.owner, options);
  await setOpeningHours(db, restaurant.restaurantId, ALWAYS_OPEN);
  return restaurant;
}

type Content = Partial<InboundMessage['content']>;

/** A customer who writes to a restaurant, and what the system did with it. */
export class Chat {
  constructor(
    private readonly db: TestDatabase,
    private readonly clock: Clock,
    readonly restaurantId: string,
    readonly phone = newPhone(),
  ) {}

  /** As the webhook leaves it. Returns the id that Meta gave it. */
  async write(content: string | Content = 'Hola'): Promise<string> {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const inbox = new MessageInbox(this.clock);
    await this.db.database.withRestaurant(this.restaurantId, (context) =>
      inbox.store(context, {
        whatsappMessageId,
        phone: this.phone,
        customerName: 'Cliente de prueba',
        sentAt: this.clock.now(),
        content: {
          kind: 'text',
          text: null,
          whatsappMediaId: null,
          ...(typeof content === 'string' ? { text: content } : content),
        },
      }),
    );
    return whatsappMessageId;
  }

  /** Our id of the last message of the customer. */
  async lastMessageId(): Promise<string> {
    return (await this.messages()).filter(({ author }) => author === 'customer').at(-1)?.id ?? '';
  }

  /** What is really stored. The newest one, if the last conversation was closed. */
  async conversation(): Promise<StoredConversation> {
    const { rows } = await this.db.owner.query<StoredConversation>(
      `SELECT c.id, mode, escalation_reason AS reason, turn_pending_since AS "pendingSince",
         turn_ready_at AS "readyAt", turn_lease_id AS "leaseId",
         turn_lease_expires_at AS "leaseExpiresAt", turn_attempts AS attempts,
         turn_count AS "turnCount", token_count AS "tokenCount",
         stalled_turns AS "stalledTurns", closed_at AS "closedAt"
       FROM conversations c JOIN customers u ON u.id = c.customer_id
       WHERE u.phone = $1 ORDER BY c.closed_at DESC NULLS FIRST, c.created_at DESC LIMIT 1`,
      [this.phone],
    );
    const [row] = rows;
    if (!row) {
      throw new Error('Ese cliente no ha escrito');
    }
    return row;
  }

  async messages() {
    const { rows } = await this.db.owner.query<{
      id: string;
      author: string;
      text: string | null;
      turnId: string | null;
      mediaKey: string | null;
      tokens: number;
    }>(
      `SELECT m.id, author, text, turn_id AS "turnId", media_key AS "mediaKey", tokens
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
         JOIN customers u ON u.id = c.customer_id
       WHERE u.phone = $1 ORDER BY sequence`,
      [this.phone],
    );
    return rows;
  }

  /** The messages of the outbox: each one costs, and is what the customer reads. */
  async answers(): Promise<string[]> {
    const { rows } = await this.db.owner.query<{ text: string }>(
      `SELECT o.text FROM outbox_messages o JOIN conversations c ON c.id = o.conversation_id
         JOIN customers u ON u.id = c.customer_id
       WHERE u.phone = $1 ORDER BY sequence`,
      [this.phone],
    );
    return rows.map(({ text }) => text);
  }

  /** What it spent on providers, from the oldest. */
  async usage() {
    const { rows } = await this.db.owner.query<{
      input: number;
      output: number;
      seconds: number;
      at: Date;
    }>(
      `SELECT input_tokens AS input, output_tokens AS output, audio_seconds AS seconds,
         e.created_at AS at
       FROM usage_entries e JOIN conversations c ON c.id = e.conversation_id
         JOIN customers u ON u.id = c.customer_id
       WHERE u.phone = $1 ORDER BY e.created_at`,
      [this.phone],
    );
    return rows;
  }

  /** So that the answers of a test only have what it is about. */
  async readDataNotice(): Promise<void> {
    await this.db.owner.query('UPDATE customers SET data_notice_sent_at = now() WHERE phone = $1', [
      this.phone,
    ]);
  }

  async customerId(): Promise<string> {
    const { rows } = await this.db.owner.query<{ id: string }>(
      'SELECT id FROM customers WHERE phone = $1',
      [this.phone],
    );
    return rows[0]?.id ?? '';
  }

  /** An order of this customer in that status, in cash and not paid. It leaves no message. */
  async order({ orders }: Pick<Orchestrator, 'orders'>, status: OrderStatus): Promise<string> {
    const content = await createMenu(this.db, this.restaurantId);
    const customer = {
      customerId: await this.customerId(),
      conversationId: (await this.conversation()).id,
    };
    const draft = await createDraft(this.db, this.restaurantId, content, customer);
    const { order } = await this.db.database.withRestaurant(this.restaurantId, (context) =>
      orders.create(context, {
        ...draft,
        takenBy: { kind: 'bot', turn: { kind: 'turn', turnId: randomUUID(), tokens: 0 } },
      }),
    );
    await this.db.owner.query('UPDATE orders SET status = $2 WHERE id = $1', [order.id, status]);
    await this.db.owner.query('DELETE FROM outbox_messages WHERE conversation_id = $1', [
      customer.conversationId,
    ]);
    return order.id;
  }
}

/** The next turn that is ready, or an error: the test expects one. */
export async function claimOne({ queue }: Orchestrator): Promise<Turn> {
  const turn = await queue.claim();
  if (!turn) {
    throw new Error('No había un turno listo');
  }
  return turn;
}

/** A chat that waits, with its turn ready. */
export async function waitingChat(
  db: TestDatabase,
  clock: FakeClock,
  restaurantId: string,
  content?: Parameters<Chat['write']>[0],
): Promise<Chat> {
  const chat = new Chat(db, clock, restaurantId);
  await chat.write(content);
  await chat.readDataNotice();
  clock.advance(3_000);
  return chat;
}
