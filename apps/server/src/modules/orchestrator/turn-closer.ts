import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import type { Prisma } from '../../platform/database/generated/client.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { recordUsage } from '../../platform/usage/record-usage.js';
import type { AgentOutcome } from '../agent/agent.js';
import { TurnEffects } from '../agent/turn-effects.js';
import { Escalation } from '../escalation/escalation.js';
import { Payments } from '../orders/payments.js';
import { Outbox, type TurnOrigin } from '../outbox/outbox.js';
import { STALLED_TURNS_LIMIT } from './turn-limits.js';
import type { Turn } from './turn-queue.js';
import {
  DATA_NOTICE,
  joinText,
  PERSON_TAKES_OVER,
  RECEIPT_KEPT,
  UNREADABLE,
} from './turn-texts.js';

/** What a turn did before closing. Nothing of it is written yet. */
export interface TurnResult {
  /** The messages that it answers. */
  messageIds: string[];
  /** The ones that are already in the bucket, from the oldest: the newest one is the receipt. */
  images: { messageId: string; mediaKey: string }[];
  /** What the customer has to know besides the answer. It goes before it (D-108). */
  notes: string[];
  /** Of the agent, or of whoever answered without it. */
  outcome: AgentOutcome;
}

export type CloseOutcome =
  | 'closed'
  /** Another worker has the conversation now, or a person: only what it spent was written. */
  | 'lost'
  /** Something changed since the agent looked at it: nothing was written, and it is repeated. */
  | 'outdated';

/** It undoes the transaction, and does not leave this file. */
class OutdatedTurn extends Error {}

/** Writes everything that a turn did, in a single transaction. */
@Injectable()
export class TurnCloser {
  constructor(
    private readonly database: Database,
    private readonly effects: TurnEffects,
    private readonly payments: Payments,
    private readonly escalation: Escalation,
    private readonly outbox: Outbox,
    private readonly clock: Clock,
  ) {}

  async close(turn: Turn, result: TurnResult): Promise<CloseOutcome> {
    try {
      return await this.database.withRestaurant(turn.restaurantId, (context) =>
        this.write(context, turn, result),
      );
    } catch (error) {
      if (error instanceof OutdatedTurn) {
        return 'outdated';
      }
      throw error;
    }
  }

  /** There was nothing to answer. It does not count as a turn. */
  closeQuietly(turn: Turn): Promise<CloseOutcome> {
    return this.database.withRestaurant(turn.restaurantId, async (context) =>
      (await this.releaseLease(context, turn, {})) ? 'closed' : 'lost',
    );
  }

  private async write(
    context: RestaurantContext,
    turn: Turn,
    { messageIds, images, notes, outcome }: TurnResult,
  ): Promise<CloseOutcome> {
    const { tx, restaurantId } = context;
    const { conversationId, customerId, turnId } = turn;
    const { tokens, outputTokens } = outcome;
    const stalled = outcome.outcome === 'finished' && outcome.stalled;
    const stalledTurns = await this.releaseLease(context, turn, {
      turnCount: { increment: 1 },
      tokenCount: { increment: tokens },
      stalledTurns: stalled ? { increment: 1 } : 0,
    });
    // Also if the turn was lost: the provider charges for it anyway.
    await recordUsage(context, {
      conversationId,
      turnId,
      at: this.clock.now(),
      inputTokens: tokens - outputTokens,
      outputTokens,
    });
    if (stalledTurns === null) {
      return 'lost';
    }
    const allNotes = [...(await this.keepReceipt(context, customerId, images)), ...notes];
    const origin: TurnOrigin = { kind: 'turn', turnId, tokens };
    if (outcome.outcome === 'failed') {
      // Its messages stay without a turn, as after the last attempt of one that fails.
      await this.escalation.escalate(context, {
        conversationId,
        reason: 'system_failure',
        notice: { turn: origin, text: null },
      });
      return 'closed';
    }
    await tx.message.updateMany({
      where: { restaurantId, conversationId, id: { in: messageIds } },
      data: { turnId },
    });

    const { ending, changes } = outcome;
    const applied = await this.effects.apply(context, {
      conversationId,
      customerId,
      origin,
      ending,
      changes,
    });
    if (applied.outcome === 'outdated') {
      throw new OutdatedTurn();
    }
    if (applied.escalation !== null) {
      await this.escalation.escalate(context, {
        conversationId,
        reason: applied.escalation,
        notice: applied.answered ? null : { turn: origin, text: null },
      });
    } else if (applied.answered) {
      return 'closed';
    } else if (ending.kind === 'escalate') {
      await this.escalation.escalate(context, {
        conversationId,
        reason: ending.reason,
        notice: { turn: origin, text: null },
      });
    } else if (ending.kind === 'confirm') {
      throw new SafeError('Un pedido confirmado quedó sin su respuesta al cliente');
    } else if (stalledTurns >= STALLED_TURNS_LIMIT) {
      // The answer goes too: it may have a summary that the cart already counts as read.
      await this.escalation.escalate(context, {
        conversationId,
        reason: 'stalled',
        notice: { turn: origin, text: joinText(PERSON_TAKES_OVER, [...allNotes, ending.text]) },
      });
    } else {
      const text = joinText(ending.text, allNotes);
      await this.outbox.enqueue(context, {
        conversationId,
        text: await this.withDataNotice(context, customerId, text),
        origin,
      });
    }
    return 'closed';
  }

  /**
   * The first thing of every close, and what locks the conversation. Null if this turn does not
   * have it any more: with its lease expired, even if nobody took it yet (T-06).
   */
  private async releaseLease(
    { tx, restaurantId }: RestaurantContext,
    { conversationId, turnId }: Turn,
    counters: Prisma.ConversationUpdateManyMutationInput,
  ): Promise<number | null> {
    const now = this.clock.now();
    const [released] = await tx.conversation.updateManyAndReturn({
      where: {
        restaurantId,
        id: conversationId,
        turnLeaseId: turnId,
        turnLeaseExpiresAt: { gt: now },
      },
      data: {
        ...counters,
        turnLeaseId: null,
        turnLeaseExpiresAt: null,
        turnAttempts: 0,
        updatedAt: now,
      },
      select: { stalledTurns: true },
    });
    return released?.stalledTurns ?? null;
  }

  /** The panel shows the image from its message, so its place is written before joining it. */
  private async keepReceipt(
    context: RestaurantContext,
    customerId: string,
    images: TurnResult['images'],
  ): Promise<string[]> {
    const { tx, restaurantId } = context;
    for (const { messageId, mediaKey } of images) {
      await tx.message.update({
        where: { restaurantId_id: { restaurantId, id: messageId } },
        data: { mediaKey },
        select: { id: true },
      });
    }
    const newest = images.at(-1);
    if (!newest) {
      return [];
    }
    const { outcome } = await this.payments.registerReceipt(context, {
      customerId,
      messageId: newest.messageId,
    });
    // Somebody may have marked the order as paid in the meantime: then it is just an image.
    return [outcome === 'attached' ? RECEIPT_KEPT : UNREADABLE];
  }

  /** Once for each customer, and only counts if they get to read it (F-20). */
  private async withDataNotice(
    { tx, restaurantId }: RestaurantContext,
    customerId: string,
    text: string,
  ): Promise<string> {
    const longer = joinText(text, [DATA_NOTICE]);
    if (longer === text) {
      return text;
    }
    const now = this.clock.now();
    const { count } = await tx.customer.updateMany({
      where: { restaurantId, id: customerId, dataNoticeSentAt: null },
      data: { dataNoticeSentAt: now, updatedAt: now },
    });
    return count === 1 ? longer : text;
  }
}
