import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import {
  CONVERSATION_IDLE_LIMIT_MS,
  TURN_LEASE_MS,
  TURN_RETRY_DELAYS_MS,
} from '../../platform/config/limits.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { recordUsage } from '../../platform/usage/record-usage.js';
import type { SpentTokens } from '../agent/agent.js';
import { Escalation } from '../escalation/escalation.js';

/** The first attempt and one after each wait. */
const MAXIMUM_ATTEMPTS = TURN_RETRY_DELAYS_MS.length + 1;

/** A conversation that this worker has for itself, until its lease expires. */
export interface Turn {
  restaurantId: string;
  conversationId: string;
  customerId: string;
  /** Another one in each attempt. It is also the lease: closing the turn demands it (D-18). */
  turnId: string;
  /** 1 the first time. */
  attempt: number;
  /** Since when the customer waits. */
  pendingSince: Date;
  /** Of the conversation, before this turn. */
  turnCount: number;
  tokenCount: number;
}

/** The conversations that wait for a turn. Each operation is a short transaction of its own. */
@Injectable()
export class TurnQueue {
  private readonly logger: AppLogger;

  constructor(
    private readonly database: Database,
    private readonly escalation: Escalation,
    private readonly clock: Clock,
    logger: AppLogger,
  ) {
    this.logger = logger.for(TurnQueue.name);
  }

  /**
   * Leases the oldest conversation that is ready. It is no longer pending: a message that arrives
   * from now on marks it again, with its own wait, and is attended in the next turn (T-07).
   */
  async claim(): Promise<Turn | undefined> {
    const maxConcurrentTurns = await this.database.maxConcurrentTurns();
    const now = this.clock.now();
    return this.database.claimPendingTurn(
      { now, maxConcurrentTurns },
      async ({ tx, restaurantId }, conversationId) => {
        const { turnPendingSince } = await tx.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { turnPendingSince: true },
        });
        const turnId = randomUUID();
        const { customerId, turnAttempts, turnCount, tokenCount } = await tx.conversation.update({
          where: { id: conversationId },
          data: {
            turnPendingSince: null,
            turnReadyAt: null,
            turnLeaseId: turnId,
            turnLeaseExpiresAt: new Date(now.getTime() + TURN_LEASE_MS),
            turnAttempts: { increment: 1 },
            updatedAt: now,
          },
          select: { customerId: true, turnAttempts: true, turnCount: true, tokenCount: true },
        });
        return {
          restaurantId,
          conversationId,
          customerId,
          turnId,
          attempt: turnAttempts,
          pendingSince: turnPendingSince ?? now,
          turnCount,
          tokenCount,
        };
      },
    );
  }

  /**
   * The turn failed and wrote nothing. It waits before the next attempt; after the last one, a
   * person takes the conversation. What it spent counts anyway. If the lease was lost, it is up to
   * whoever has it now.
   */
  async giveBack(turn: Turn, { tokens, outputTokens }: SpentTokens): Promise<void> {
    await this.database.withRestaurant(turn.restaurantId, (context) =>
      this.repeatOrEscalate(context, turn, {
        delayMs: TURN_RETRY_DELAYS_MS[turn.attempt - 1] ?? 0,
        tokens,
        outputTokens,
      }),
    );
  }

  /** Watchdog: a turn whose worker died or got stuck. False if there is none. */
  async releaseExpired(): Promise<boolean> {
    const released = await this.database.claimExpiredTurn(
      this.clock.now(),
      async (context, conversationId) => {
        const { restaurantId, tx } = context;
        const lease = await tx.conversation.findUniqueOrThrow({
          where: { id: conversationId },
          select: { turnLeaseId: true, turnLeaseExpiresAt: true, turnAttempts: true },
        });
        // The function only returns a conversation with a lease, and both go together.
        if (lease.turnLeaseId !== null && lease.turnLeaseExpiresAt !== null) {
          const turn = {
            restaurantId,
            conversationId,
            turnId: lease.turnLeaseId,
            attempt: lease.turnAttempts,
            pendingSince: new Date(lease.turnLeaseExpiresAt.getTime() - TURN_LEASE_MS),
          };
          this.logger.warn('Venció la reserva de un turno', fieldsOf(turn));
          await this.repeatOrEscalate(context, turn, {
            delayMs: 0,
            tokens: 0,
            outputTokens: 0,
          });
        }
        return true;
      },
    );
    return released ?? false;
  }

  /** Watchdog: a conversation that ended a day ago. The next message opens another (P-07). */
  async closeIdle(): Promise<boolean> {
    const now = this.clock.now();
    const closed = await this.database.claimIdleConversation(
      new Date(now.getTime() - CONVERSATION_IDLE_LIMIT_MS),
      async ({ tx, restaurantId }, conversationId) => {
        await tx.conversation.update({
          where: { id: conversationId },
          data: { closedAt: now, updatedAt: now },
          select: { id: true },
        });
        this.logger.info('Se cerró una conversación sin actividad', {
          restaurant_id: restaurantId,
          conversation_id: conversationId,
        });
        return true;
      },
    );
    return closed ?? false;
  }

  private async repeatOrEscalate(
    context: RestaurantContext,
    turn: Pick<Turn, 'restaurantId' | 'conversationId' | 'turnId' | 'attempt' | 'pendingSince'>,
    { delayMs, tokens, outputTokens }: { delayMs: number } & SpentTokens,
  ): Promise<void> {
    const { tx, restaurantId } = context;
    const { conversationId, turnId, pendingSince } = turn;
    const now = this.clock.now();
    // It keeps the place in the queue that it had, and never brings closer what already waits.
    const released = await tx.$executeRaw`
      UPDATE conversations SET
        turn_lease_id = NULL,
        turn_lease_expires_at = NULL,
        turn_pending_since = LEAST(turn_pending_since, ${pendingSince.toISOString()}::timestamptz),
        turn_ready_at = GREATEST(turn_ready_at, ${new Date(now.getTime() + delayMs).toISOString()}::timestamptz),
        token_count = token_count + ${tokens}::int,
        updated_at = ${now.toISOString()}::timestamptz
      WHERE restaurant_id = ${restaurantId}::uuid AND id = ${conversationId}::uuid
        AND turn_lease_id = ${turnId}::uuid`;
    // Also without the lease: the provider charges for it anyway.
    const inputTokens = tokens - outputTokens;
    await recordUsage(context, { conversationId, turnId, at: now, inputTokens, outputTokens });
    if (released === 0 || turn.attempt < MAXIMUM_ATTEMPTS) {
      return;
    }
    // The messages stay without a turn: if the person gives the conversation back without having
    // written, the bot still has to answer them. Escalating removes the turn that was left pending.
    await this.escalation.escalate(context, {
      conversationId,
      reason: 'system_failure',
      notice: { turn: { kind: 'turn', turnId, tokens }, text: null },
    });
    this.logger.error('Un turno falló en todos sus intentos', fieldsOf(turn));
  }
}

export function fieldsOf({
  restaurantId,
  conversationId,
  turnId,
  attempt,
}: Pick<Turn, 'restaurantId' | 'conversationId' | 'turnId' | 'attempt'>) {
  return {
    restaurant_id: restaurantId,
    conversation_id: conversationId,
    turn_id: turnId,
    attempt,
  };
}
