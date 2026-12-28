import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { Escalation } from '../../../src/modules/escalation/escalation.js';
import { EscalationModule } from '../../../src/modules/escalation/escalation.module.js';
import type { FakeTurns } from '../../../src/modules/escalation/fake-escalation.js';
import { PostgresEscalation } from '../../../src/modules/escalation/postgres-escalation.js';
import { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import { PostgresOutbox } from '../../../src/modules/outbox/postgres-outbox.js';
import { MessageInbox } from '../../../src/modules/webhook/message-inbox.js';
import { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import { PANEL_ALERTS_CHANNEL, PanelAlerts } from '../../../src/platform/alerts/panel-alerts.js';
import { PostgresPanelAlerts } from '../../../src/platform/alerts/postgres-panel-alerts.js';
import { Clock, SystemClock } from '../../../src/platform/clock/clock.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { AppLogger } from '../../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../../src/platform/logging/log-writer.js';
import { describeEscalationContract } from '../../support/contracts/escalation-contract.js';
import {
  createConversation,
  createRestaurant,
  createStaffUser,
  PHONE,
} from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const MINUTE = 60_000;

function loggerTo(lines: string[], clock: Clock): AppLogger {
  const write = (line: string) => lines.push(line);
  return new AppLogger(new LogWriter({ clock, level: 'debug', json: true, secrets: [], write }));
}

/** What is really stored, without the row policies. */
async function stored(db: TestDatabase, conversationId: string) {
  const { rows } = await db.owner.query<{
    mode: string;
    reason: string | null;
    staffUserId: string | null;
    pendingSince: Date | null;
    readyAt: Date | null;
    leaseId: string | null;
    leaseExpiresAt: Date | null;
    attempts: number;
    stalledTurns: number;
    turnCount: number;
    tokenCount: number;
    updatedAt: Date;
  }>(
    `SELECT mode, escalation_reason AS reason, assigned_staff_user_id AS "staffUserId",
       turn_pending_since AS "pendingSince", turn_ready_at AS "readyAt",
       turn_lease_id AS "leaseId", turn_lease_expires_at AS "leaseExpiresAt",
       turn_attempts AS attempts, stalled_turns AS "stalledTurns", turn_count AS "turnCount",
       token_count AS "tokenCount", updated_at AS "updatedAt"
     FROM conversations WHERE id = $1`,
    [conversationId],
  );
  const [row] = rows;
  if (!row) {
    throw new Error('No existe esa conversación');
  }
  return row;
}

async function setTurns(
  db: TestDatabase,
  conversationId: string,
  turns: FakeTurns,
  now: Date,
): Promise<void> {
  await db.owner.query(
    `UPDATE conversations SET
       turn_pending_since = $2, turn_ready_at = $2, turn_lease_id = $3, turn_lease_expires_at = $4,
       turn_attempts = $5, stalled_turns = $6, turn_count = $7, token_count = $8
     WHERE id = $1`,
    [
      conversationId,
      turns.pending ? now : null,
      turns.leased ? randomUUID() : null,
      turns.leased ? new Date(now.getTime() + MINUTE) : null,
      turns.attempts,
      turns.stalledTurns,
      turns.turnCount,
      turns.tokenCount,
    ],
  );
}

describeEscalationContract('PostgresEscalation', async () => {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  const outbox = new FakeOutbox(alerts);
  const clock = new SystemClock();
  return {
    escalation: new PostgresEscalation(outbox, alerts, clock, loggerTo([], clock)),
    outbox,
    alerts,
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    createStaffUser: (restaurantId) => createStaffUser(db.owner, restaurantId),
    createConversation: async (restaurantId, turns) => {
      const { conversationId } = await db.database.withRestaurant(restaurantId, (context) =>
        createConversation(context),
      );
      await setTurns(db, conversationId, turns, clock.now());
      return conversationId;
    },
    turnsOf: async (_restaurantId, conversationId) => {
      const row = await stored(db, conversationId);
      // The two columns of each pair go together, or Postgres refuses the row.
      return {
        pending: row.pendingSince !== null,
        leased: row.leaseId !== null,
        attempts: row.attempts,
        stalledTurns: row.stalledTurns,
        turnCount: row.turnCount,
        tokenCount: row.tokenCount,
      };
    },
    closeConversation: async (_restaurantId, conversationId) => {
      await db.owner.query('UPDATE conversations SET closed_at = now() WHERE id = $1', [
        conversationId,
      ]);
    },
    close: () => db.drop(),
  };
});

describe('PostgresEscalation', () => {
  const now = new Date('2026-12-28T00:30:00Z');
  const clock = new FakeClock(now);
  const lines: string[] = [];
  const alerts = new PostgresPanelAlerts();
  const outbox = new PostgresOutbox(alerts, clock);
  const escalation = new PostgresEscalation(outbox, alerts, clock, loggerTo(lines, clock));
  const inbox = new MessageInbox(clock);
  const received: unknown[] = [];
  let db: TestDatabase;
  let restaurantId: string;
  let staffUserId: string;
  let conversationId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    db.app.on('notification', ({ payload }) => received.push(JSON.parse(payload ?? 'null')));
    await db.app.query(`LISTEN ${PANEL_ALERTS_CHANNEL}`);
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    clock.set(now);
    // A worker looks at every restaurant: what another test left pending would be taken first.
    await db.owner.query(
      'UPDATE conversations SET turn_pending_since = NULL, turn_ready_at = NULL',
    );
    ({ restaurantId, staffUserId } = await createRestaurant(db.owner));
    ({ conversationId } = await inRestaurant((context) => createConversation(context)));
    received.length = 0;
    lines.length = 0;
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const escalateIn = (context: RestaurantContext, turnId = randomUUID()) =>
    escalation.escalate(context, {
      conversationId,
      reason: 'customer_request',
      notice: { turn: { kind: 'turn', turnId, tokens: 80 }, text: null },
    });
  const escalate = () => inRestaurant((context) => escalateIn(context));
  const take = () =>
    inRestaurant((context) => escalation.take(context, { conversationId, staffUserId }));
  const release = () =>
    inRestaurant((context) => escalation.release(context, { conversationId, staffUserId }));

  const receiveMessage = () =>
    inRestaurant((context) =>
      inbox.store(context, {
        whatsappMessageId: `wamid.${randomUUID()}`,
        phone: PHONE,
        customerName: null,
        sentAt: clock.now(),
        content: { kind: 'text', text: 'Hola', whatsappMediaId: null },
      }),
    );

  /** Which conversation a worker would attend now. */
  const claimTurn = () =>
    db.database.claimPendingTurn({ now: clock.now(), maxConcurrentTurns: 50 }, (_context, id) =>
      Promise.resolve(id),
    );

  /** Postgres delivers what is waiting before it answers a query of the listening connection. */
  const arrivedAlerts = async () => {
    await db.app.query('SELECT 1');
    return received;
  };

  const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

  const queuedTexts = async () => {
    const { rows } = await db.owner.query<{ text: string }>(
      'SELECT text FROM outbox_messages WHERE conversation_id = $1',
      [conversationId],
    );
    return rows.map(({ text }) => text);
  };

  it('is what the processes receive when they ask for the escalation', async () => {
    const provided = new Map<unknown, unknown>([
      [Clock, clock],
      [PanelAlerts, alerts],
      [AppLogger, loggerTo([], clock)],
    ]);
    const module = await Test.createTestingModule({ imports: [EscalationModule] })
      .useMocker((token) => provided.get(token))
      .compile();

    expect(module.get(Escalation)).toBeInstanceOf(PostgresEscalation);
  });

  it('answers the turn with the fixed text, and the alert arrives when it commits', async () => {
    const turnId = randomUUID();
    await inRestaurant(async (context) => {
      await escalateIn(context, turnId);
      expect(await arrivedAlerts()).toEqual([]);
    });

    expect(await queuedTexts()).toEqual([
      'Te va a atender una persona del restaurante por este mismo chat.',
    ]);
    const { rows } = await db.owner.query(
      'SELECT author, turn_id AS "turnId", tokens FROM messages WHERE conversation_id = $1',
      [conversationId],
    );
    expect(rows).toEqual([{ author: 'bot', turnId, tokens: 80 }]);
    expect(await stored(db, conversationId)).toMatchObject({ mode: 'human', updatedAt: now });
    expect(await arrivedAlerts()).toEqual([
      { restaurantId, alert: { kind: 'conversation_escalated', conversationId } },
    ]);
  });

  it.each([
    ['escalate', escalateIn],
    [
      'take',
      (context: RestaurantContext) => escalation.take(context, { conversationId, staffUserId }),
    ],
  ])('leaves nothing if the transaction is undone: %s', async (_name, change) => {
    const before = await stored(db, conversationId);

    const undone = inRestaurant(async (context) => {
      await change(context);
      throw new Error('Se deshace');
    });

    await expect(undone).rejects.toThrow('Se deshace');
    expect(await stored(db, conversationId)).toEqual(before);
    expect(await queuedTexts()).toEqual([]);
    expect(await arrivedAlerts()).toEqual([]);
  });

  it('leaves nothing if the release is undone', async () => {
    await escalate();
    const before = await stored(db, conversationId);

    const undone = inRestaurant(async (context) => {
      await escalation.release(context, { conversationId, staffUserId });
      throw new Error('Se deshace');
    });

    await expect(undone).rejects.toThrow('Se deshace');
    expect(await stored(db, conversationId)).toEqual(before);
    expect(await claimTurn()).toBeUndefined();
  });

  it('keeps the bot quiet while a person attends, also with new messages (F-08)', async () => {
    await receiveMessage();
    await escalate();
    await receiveMessage();
    clock.advance(MINUTE);

    expect(await claimTurn()).toBeUndefined();
  });

  it('gives no turn to a message that arrives while it escalates', async () => {
    let arriving: Promise<unknown> | undefined;
    await inRestaurant(async (context) => {
      await escalateIn(context);
      arriving = receiveMessage();
      await untilSomeoneWaits();
    });

    expect(await arriving).toEqual({ outcome: 'stored', conversationId });
    clock.advance(MINUTE);
    expect(await claimTurn()).toBeUndefined();
  });

  it('drops the lease of the turn that is running, so nobody picks it up again', async () => {
    await setTurns(
      db,
      conversationId,
      { pending: true, leased: true, attempts: 1, stalledTurns: 1, turnCount: 3, tokenCount: 900 },
      now,
    );

    await take();
    clock.advance(10 * MINUTE);

    expect(await claimTurn()).toBeUndefined();
    const expired = await db.database.claimExpiredTurn(clock.now(), (_context, id) =>
      Promise.resolve(id),
    );
    expect(expired).toBeUndefined();
  });

  it('leaves a turn that a worker can take at once when it goes back to the bot', async () => {
    await escalate();
    await take();
    await receiveMessage();
    clock.advance(MINUTE);
    await release();

    expect(await stored(db, conversationId)).toMatchObject({
      mode: 'bot',
      reason: null,
      staffUserId: null,
      pendingSince: clock.now(),
      readyAt: clock.now(),
      updatedAt: clock.now(),
    });
    expect(await claimTurn()).toBe(conversationId);
  });

  it('takes one that is being escalated only after that ends, and keeps its reason', async () => {
    let taking: ReturnType<typeof take> | undefined;
    await inRestaurant(async (context) => {
      await escalateIn(context);
      taking = take();
      await untilSomeoneWaits();
    });

    expect(await taking).toEqual({ outcome: 'taken' });
    expect(await stored(db, conversationId)).toMatchObject({
      reason: 'customer_request',
      staffUserId,
    });
  });

  it('says what is true after a release that it had to wait for', async () => {
    await take();
    const other = await createStaffUser(db.owner, restaurantId);
    let taking: Promise<unknown> | undefined;
    await inRestaurant(async (context) => {
      await escalation.release(context, { conversationId, staffUserId });
      taking = inRestaurant((later) =>
        escalation.take(later, { conversationId, staffUserId: other }),
      );
      await untilSomeoneWaits();
    });

    expect(await taking).toEqual({ outcome: 'taken' });
    expect(await stored(db, conversationId)).toMatchObject({ mode: 'human', staffUserId: other });
  });

  it('does not leave two transactions that already wrote in the thread waiting for each other', async () => {
    let written = 0;
    const writeAnd = <T>(change: (context: RestaurantContext) => Promise<T>) =>
      inRestaurant(async (context) => {
        await context.tx.message.create({
          data: {
            restaurantId,
            conversationId,
            author: 'staff',
            staffUserId,
            kind: 'text',
            text: 'Hola',
          },
        });
        written += 1;
        while (written < 2) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        return change(context);
      });

    const [escalated, taken] = await Promise.all([
      writeAnd((context) => escalateIn(context)),
      writeAnd((context) => escalation.take(context, { conversationId, staffUserId })),
    ]);

    expect(taken).toEqual({ outcome: 'taken' });
    expect(await queuedTexts()).toHaveLength(escalated.escalated ? 1 : 0);
    expect(await stored(db, conversationId)).toMatchObject({ mode: 'human', staffUserId });
  });

  it('does not escalate one that closes meanwhile', async () => {
    let escalating: Promise<unknown> | undefined;
    await inRestaurant(async ({ tx }) => {
      await tx.conversation.update({ where: { id: conversationId }, data: { closedAt: now } });
      escalating = escalate().catch((error: unknown) => error);
      await untilSomeoneWaits();
    });

    expect(await escalating).toMatchObject({
      message: 'No hay una conversación abierta para escalar',
    });
    expect(await stored(db, conversationId)).toMatchObject({ mode: 'bot' });
    expect(await queuedTexts()).toEqual([]);
  });

  it('changes only that conversation', async () => {
    const { conversationId: other } = await inRestaurant((context) =>
      createConversation(context, '573000000002'),
    );
    const before = await stored(db, other);

    await escalate();
    await take();
    await release();

    expect(await stored(db, other)).toEqual(before);
  });

  it('is not taken by somebody of another restaurant', async () => {
    const { staffUserId: stranger } = await createRestaurant(db.owner);

    await expect(
      inRestaurant((context) =>
        escalation.take(context, { conversationId, staffUserId: stranger }),
      ),
    ).rejects.toThrow();
    expect(await stored(db, conversationId)).toMatchObject({ mode: 'bot', staffUserId: null });
  });

  it('refuses a stored reason that it does not know, and it can still change hands', async () => {
    await db.owner.query(
      `UPDATE conversations SET mode = 'human', escalation_reason = 'texto raro' WHERE id = $1`,
      [conversationId],
    );

    await expect(
      inRestaurant((context) => escalation.attentionOf(context, conversationId)),
    ).rejects.toThrow('La conversación tiene un motivo de escalamiento desconocido');
    expect(await take()).toEqual({ outcome: 'taken' });
    expect(await release()).toEqual({ outcome: 'released' });
  });

  it('leaves in the logs who did what, once for each change', async () => {
    await escalate();
    await escalate();
    await take();
    await take();
    await release();
    await release();

    const ids = { restaurant_id: restaurantId, conversation_id: conversationId };
    expect(logged()).toMatchObject([
      { message: 'La conversación pasó a una persona', ...ids, reason: 'customer_request' },
      { message: 'Un encargado tomó la conversación', ...ids, staff_user_id: staffUserId },
      {
        message: 'Un encargado devolvió la conversación al bot',
        ...ids,
        staff_user_id: staffUserId,
      },
    ]);
  });

  async function untilSomeoneWaits(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rowCount } = await db.owner.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (rowCount) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Nadie quedó esperando');
  }
});
