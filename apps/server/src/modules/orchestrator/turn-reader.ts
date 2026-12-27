import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import { THREAD_HISTORY_LIMIT } from '../../platform/config/limits.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import type { MessageKind } from '../../platform/database/generated/enums.js';
import type { ThreadMessage } from '../agent/agent.js';
import { Catalog, type OpenStatus } from '../catalog/catalog.js';
import { Escalation } from '../escalation/escalation.js';
import { type Order, Orders } from '../orders/orders.js';
import { TURN_RATE_LIMIT, TURN_RATE_WINDOW_MS } from './turn-limits.js';
import type { Turn } from './turn-queue.js';

export interface PendingMessage {
  id: string;
  /** Order of arrival in the thread. */
  sequence: bigint;
  kind: MessageKind;
  /** Of an image, what was written under it. Of a voice note, its transcription if it has one. */
  text: string | null;
}

/** What there is to answer, and what decides how, all read in one transaction. */
export interface TurnSituation {
  restaurantName: string;
  /** At least one, as they arrived. */
  messages: PendingMessage[];
  history: ThreadMessage[];
  opening: OpenStatus;
  /** Too many turns or tokens, or too many turns in a short time. */
  isOverLimits: boolean;
  /** The customer waits for an order: they may ask for it or cancel it at any time (D-103). */
  hasOrderInProgress: boolean;
  /** An image may be its receipt, also after it was delivered (F-25). */
  hasUnpaidOrder: boolean;
}

@Injectable()
export class TurnReader {
  constructor(
    private readonly database: Database,
    private readonly escalation: Escalation,
    private readonly catalog: Catalog,
    private readonly orders: Orders,
    private readonly clock: Clock,
  ) {}

  /** Null if there is nothing to answer, or if it is a person who has to do it. */
  read(turn: Turn): Promise<TurnSituation | null> {
    return this.database.withRestaurant(turn.restaurantId, async (context) => {
      const attention = await this.escalation.attentionOf(context, turn.conversationId);
      if (attention?.mode !== 'bot') {
        return null;
      }
      const messages = await this.pendingMessages(context, turn);
      if (messages.length === 0) {
        return null;
      }
      const restaurant = await context.tx.restaurant.findUniqueOrThrow({
        where: { id: context.restaurantId },
        select: { name: true, maxTurnsPerConversation: true, maxTokensPerConversation: true },
      });
      const orders = await this.orders.listOfCustomer(context, turn.customerId);
      return {
        restaurantName: restaurant.name,
        messages,
        history: await this.history(context, turn, messages),
        opening: (await this.catalog.getOpeningHours(context)).status,
        isOverLimits:
          turn.turnCount >= restaurant.maxTurnsPerConversation ||
          turn.tokenCount >= restaurant.maxTokensPerConversation ||
          (await this.recentTurns(context, turn)) >= TURN_RATE_LIMIT,
        hasOrderInProgress: orders.some(isInProgress),
        hasUnpaidOrder: orders.some(isUnpaid),
      };
    });
  }

  /** The ones without a turn since a person last wrote: they answered what was before (D-102). */
  private async pendingMessages(
    { tx, restaurantId }: RestaurantContext,
    { conversationId }: Turn,
  ): Promise<PendingMessage[]> {
    const lastOfStaff = await tx.message.findFirst({
      where: { restaurantId, conversationId, author: 'staff' },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    return tx.message.findMany({
      where: {
        restaurantId,
        conversationId,
        author: 'customer',
        turnId: null,
        ...(lastOfStaff && { sequence: { gt: lastOfStaff.sequence } }),
      },
      orderBy: { sequence: 'asc' },
      select: { id: true, sequence: true, kind: true, text: true },
    });
  }

  /**
   * What has no text, such as an image, says nothing to the model. A message that arrived since the
   * pending ones were read belongs to the next turn, not to this one.
   */
  private async history(
    { tx, restaurantId }: RestaurantContext,
    { conversationId }: Turn,
    pending: PendingMessage[],
  ): Promise<ThreadMessage[]> {
    const last = pending.at(-1);
    const newestFirst = await tx.message.findMany({
      where: {
        restaurantId,
        conversationId,
        id: { notIn: pending.map(({ id }) => id) },
        AND: [{ text: { not: null } }, { text: { not: '' } }],
        ...(last && { NOT: { author: 'customer', sequence: { gt: last.sequence } } }),
      },
      orderBy: { sequence: 'desc' },
      take: THREAD_HISTORY_LIMIT,
      select: { author: true, text: true },
    });
    return newestFirst.reverse().map(({ author, text }) => ({ author, text: text ?? '' }));
  }

  /**
   * How many times the bot answered lately. The count of the conversation starts again when a person
   * gives it back, and the ones before that do not count: otherwise it would escalate at once.
   */
  private async recentTurns(
    { tx, restaurantId }: RestaurantContext,
    { conversationId, turnCount }: Turn,
  ): Promise<number> {
    const answers = await tx.message.count({
      where: {
        restaurantId,
        conversationId,
        author: 'bot',
        turnId: { not: null },
        createdAt: { gt: new Date(this.clock.now().getTime() - TURN_RATE_WINDOW_MS) },
      },
    });
    return Math.min(answers, turnCount);
  }
}

function isInProgress({ status }: Order): boolean {
  return status !== 'delivered' && status !== 'cancelled' && status !== 'rejected';
}

/** The ones that may receive a receipt, as in `Payments`. */
function isUnpaid({ status, payment }: Order): boolean {
  return payment.status !== 'paid' && status !== 'cancelled' && status !== 'rejected';
}
