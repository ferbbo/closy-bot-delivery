import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { z } from 'zod';

import {
  DATABASE_CONNECTION_LIMIT_MS,
  DATABASE_IDLE_TRANSACTION_LIMIT_MS,
  DATABASE_LOCK_LIMIT_MS,
  DATABASE_STATEMENT_LIMIT_MS,
} from '../config/limits.js';
import { SafeError } from '../logging/safe-error.js';
import { type Prisma, PrismaClient } from './generated/client.js';
import type { OrderStatus } from './generated/enums.js';

/** An open transaction that already declared its restaurant. Every repository asks for one. */
export interface RestaurantContext {
  readonly restaurantId: string;
  readonly tx: Prisma.TransactionClient;
}

/** With the names of `Signal`. Null: there is too little data to tell. */
export interface DatabaseSignals {
  /** Seconds since the customer who has waited the longest began to wait. */
  oldest_pending_turn: number | null;
  /** Seconds that 95 of every 100 answers took at most, from the last message of the customer. */
  slow_turns: number | null;
  failed_messages: number;
  /** From 0 to 1. */
  database_connections: number;
}

/** How much each one grew: 0.3 is 30 % more. */
export interface WeeklySignals {
  tokens_per_order: number | null;
  messages_per_order: number | null;
}

/** From the first moment to the second, which is not included. */
export interface Period {
  from: Date;
  to: Date;
}

/** Orders that the agent took in one restaurant, all with that status. */
export interface BusinessOrders {
  restaurantId: string;
  status: OrderStatus;
  /** Somebody of the restaurant wrote in the conversation before the order. */
  helped: boolean;
  orders: number;
  total: number;
}

export interface BusinessUsage {
  restaurantId: string;
  name: string;
  conversations: number;
  conversationsWithStaff: number;
  messagesSent: number;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
}

type Work<T> = (context: RestaurantContext) => Promise<T>;
type ClaimedWork<T> = (context: RestaurantContext, id: string) => Promise<T>;

const restaurantIdSchema = z.guid();

/**
 * The only way to Postgres. There is no query without a restaurant: the client is private, and what
 * happens before the restaurant is known goes through the functions of D-20, which only return
 * identifiers. What crosses all of them, for whoever operates the service, only returns sums.
 */
export class Database implements OnModuleInit, OnApplicationShutdown {
  private readonly prisma: PrismaClient | undefined;

  /** Without a URL the process starts, but every query fails: the database has no fake version. */
  constructor(url: string | undefined) {
    if (url !== undefined) {
      // Postgres enforces these limits, so they hold even if this process hangs or disappears: a
      // query that waits forever would keep a connection, and a dead worker would keep its locks.
      const adapter = new PrismaPg({
        connectionString: url,
        connectionTimeoutMillis: DATABASE_CONNECTION_LIMIT_MS,
        lock_timeout: DATABASE_LOCK_LIMIT_MS,
        statement_timeout: DATABASE_STATEMENT_LIMIT_MS,
        idle_in_transaction_session_timeout: DATABASE_IDLE_TRANSACTION_LIMIT_MS,
      });
      this.prisma = new PrismaClient({ adapter });
    }
  }

  async onModuleInit(): Promise<void> {
    if (this.prisma) {
      await this.assertPoliciesApply();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.prisma?.$disconnect();
  }

  /** Runs the work in one short transaction, which only sees and changes that restaurant. */
  async withRestaurant<T>(restaurantId: string, work: Work<T>): Promise<T> {
    if (!restaurantIdSchema.safeParse(restaurantId).success) {
      throw new SafeError('Falta el restaurante: ninguna consulta corre sin uno válido');
    }
    return this.client.$transaction(async (tx) => {
      await declareRestaurant(tx, restaurantId);
      return work({ restaurantId, tx });
    });
  }

  /** Webhook: the restaurant whose number received the message. */
  async findRestaurantByPhoneNumberId(phoneNumberId: string): Promise<string | undefined> {
    const [row] = await this.client.$queryRaw<{ id: string | null }[]>`
      SELECT find_restaurant_by_phone_number_id(${phoneNumberId}) AS id`;
    return row?.id ?? undefined;
  }

  /** Panel sign-in: whose active account it is. It does not check the password. */
  async findStaffUserByUsername(
    username: string,
  ): Promise<{ restaurantId: string; staffUserId: string } | undefined> {
    const [row] = await this.client.$queryRaw<{ restaurantId: string; staffUserId: string }[]>`
      SELECT restaurant_id AS "restaurantId", staff_user_id AS "staffUserId"
      FROM find_staff_user_by_username(${username})`;
    return row;
  }

  /** Sign-in of whoever operates the service: whose active account it is. */
  async findAdminUserByUsername(username: string): Promise<string | undefined> {
    const [row] = await this.client.$queryRaw<{ id: string | null }[]>`
      SELECT find_admin_user_by_username(${username}) AS id`;
    return row?.id ?? undefined;
  }

  /** Nothing if it was deactivated. */
  async readAdminUser(id: string): Promise<{ name: string; passwordHash: string } | undefined> {
    const [row] = await this.client.$queryRaw<{ name: string; passwordHash: string }[]>`
      SELECT name, password_hash AS "passwordHash" FROM read_admin_user(${id}::uuid)`;
    return row;
  }

  /** Turns that may run at once in all the restaurants. It changes without a deployment (P-08). */
  async maxConcurrentTurns(): Promise<number> {
    const [row] = await this.client.$queryRaw<{ limit: number | null }[]>`
      SELECT max_concurrent_turns() AS limit`;
    if (typeof row?.limit !== 'number') {
      throw new SafeError(
        'Falta la fila de system_settings: no se sabe cuántos turnos pueden correr',
      );
    }
    return row.limit;
  }

  /**
   * Locks the oldest conversation with a turn ready to run and does the work in the same
   * transaction. The work must write its lease before it ends: that is what keeps others away.
   */
  claimPendingTurn<T>(
    { now, maxConcurrentTurns }: { now: Date; maxConcurrentTurns: number },
    work: ClaimedWork<T>,
  ): Promise<T | undefined> {
    return this.claim(
      (tx) => tx.$queryRaw`
        SELECT restaurant_id AS "restaurantId", conversation_id AS id
        FROM lock_next_pending_turn(${now.toISOString()}::timestamptz, ${maxConcurrentTurns}::int)`,
      work,
    );
  }

  /** Watchdog: locks a conversation whose lease expired. The work must release it. */
  claimExpiredTurn<T>(now: Date, work: ClaimedWork<T>): Promise<T | undefined> {
    return this.claim(
      (tx) => tx.$queryRaw`
        SELECT restaurant_id AS "restaurantId", conversation_id AS id
        FROM lock_next_expired_turn(${now.toISOString()}::timestamptz)`,
      work,
    );
  }

  /**
   * Watchdog: locks an open conversation without messages since that moment, without a turn, without
   * an order on its way and with nobody attending it. The work must close it.
   */
  claimIdleConversation<T>(idleSince: Date, work: ClaimedWork<T>): Promise<T | undefined> {
    return this.claim(
      (tx) => tx.$queryRaw`
        SELECT restaurant_id AS "restaurantId", conversation_id AS id
        FROM lock_next_idle_conversation(${idleSince.toISOString()}::timestamptz)`,
      work,
    );
  }

  /**
   * Locks the next message to send, in order within its conversation. The work must move its next
   * attempt or its status: the call to Meta comes after, with no transaction open.
   */
  claimOutboxMessage<T>(now: Date, work: ClaimedWork<T>): Promise<T | undefined> {
    return this.claim(
      (tx) => tx.$queryRaw`
        SELECT restaurant_id AS "restaurantId", outbox_message_id AS id
        FROM lock_next_outbox_message(${now.toISOString()}::timestamptz)`,
      work,
    );
  }

  /** What has to be watched and only Postgres knows, of all the restaurants together: numbers. */
  async readSignals(now: Date): Promise<DatabaseSignals> {
    const [row] = await this.client.$queryRaw<DatabaseSignals[]>`
      SELECT oldest_pending_turn, slow_turns, failed_messages, database_connections
      FROM current_signals(${now.toISOString()}::timestamptz)`;
    if (!row) {
      throw new SafeError('Postgres no devolvió las señales');
    }
    return row;
  }

  /** The same, for what compares the last seven days with the seven before. */
  async readWeeklySignals(now: Date): Promise<WeeklySignals> {
    const [row] = await this.client.$queryRaw<WeeklySignals[]>`
      SELECT tokens_per_order, messages_per_order
      FROM weekly_signals(${now.toISOString()}::timestamptz)`;
    if (!row) {
      throw new SafeError('Postgres no devolvió las señales de la semana');
    }
    return row;
  }

  /** Administration: what the agent took in each restaurant. Without orders, there is no row. */
  readBusinessOrders({ from, to }: Period): Promise<BusinessOrders[]> {
    return this.client.$queryRaw<BusinessOrders[]>`
      SELECT restaurant_id AS "restaurantId", status::text AS status, helped, orders, total
      FROM business_orders(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)`;
  }

  /** Administration: every restaurant, by name, with what it used. */
  readBusinessUsage({ from, to }: Period): Promise<BusinessUsage[]> {
    return this.client.$queryRaw<BusinessUsage[]>`
      SELECT restaurant_id AS "restaurantId", name, conversations,
        conversations_with_staff AS "conversationsWithStaff", messages_sent AS "messagesSent",
        input_tokens AS "inputTokens", output_tokens AS "outputTokens", audio_seconds AS "audioSeconds"
      FROM business_usage(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)`;
  }

  private claim<T>(
    lockNext: (tx: Prisma.TransactionClient) => Promise<{ restaurantId: string; id: string }[]>,
    work: ClaimedWork<T>,
  ): Promise<T | undefined> {
    return this.client.$transaction(async (tx) => {
      const [claimed] = await lockNext(tx);
      if (!claimed) {
        return undefined;
      }
      await declareRestaurant(tx, claimed.restaurantId);
      return work({ restaurantId: claimed.restaurantId, tx }, claimed.id);
    });
  }

  private get client(): PrismaClient {
    if (!this.prisma) {
      throw new SafeError('Falta DATABASE_URL: no hay base de datos configurada');
    }
    return this.prisma;
  }

  /**
   * The owner of the tables and the superusers skip the row policies without any error. Starting
   * with one of them would remove the separation between restaurants, so the process does not start.
   */
  private async assertPoliciesApply(): Promise<void> {
    const [row] = await this.client.$queryRaw<{ apply: boolean | null }[]>`
      SELECT bool_and(row_security_active(c.oid)) AS apply
      FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`;
    if (row?.apply !== true) {
      throw new SafeError(
        'DATABASE_URL debe usar el rol closy_app sobre una base migrada: con el rol actual no se aplican las políticas de fila',
      );
    }
  }
}

async function declareRestaurant(tx: Prisma.TransactionClient, restaurantId: string) {
  // The third argument makes it local: it ends with the transaction, not with the connection.
  await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${restaurantId}, true)`;
}
