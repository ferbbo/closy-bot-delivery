import { Injectable } from '@nestjs/common';

import { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { ConversationMode } from '../../platform/database/generated/enums.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { Outbox } from '../outbox/outbox.js';
import {
  type Attention,
  Escalation,
  type EscalationReason,
  escalationReasonSchema,
  type EscalationRequest,
  type ReleaseOutcome,
  type StaffRequest,
  type TakeOutcome,
} from './escalation.js';

/** Neutral on purpose: it also answers insults and failures of ours (D-80). */
const DEFAULT_NOTICE = 'Te va a atender una persona del restaurante por este mismo chat.';

/** Without a pending turn nobody picks it up, and without its lease the running one cannot close. */
const NO_TURN = {
  turnPendingSince: null,
  turnReadyAt: null,
  turnLeaseId: null,
  turnLeaseExpiresAt: null,
} as const;

interface LockedConversation {
  mode: ConversationMode;
  assignedStaffUserId: string | null;
}

@Injectable()
export class PostgresEscalation extends Escalation {
  private readonly logger: AppLogger;

  constructor(
    private readonly outbox: Outbox,
    private readonly alerts: PanelAlerts,
    private readonly clock: Clock,
    logger: AppLogger,
  ) {
    super();
    this.logger = logger.for(PostgresEscalation.name);
  }

  async attentionOf(
    { tx, restaurantId }: RestaurantContext,
    conversationId: string,
  ): Promise<Attention | null> {
    const conversation = await tx.conversation.findFirst({
      where: { restaurantId, id: conversationId },
      select: { mode: true, escalationReason: true, assignedStaffUserId: true },
    });
    if (!conversation) {
      return null;
    }
    return conversation.mode === 'bot'
      ? { mode: 'bot' }
      : {
          mode: 'human',
          reason: readReason(conversation.escalationReason),
          staffUserId: conversation.assignedStaffUserId,
        };
  }

  async escalate(
    context: RestaurantContext,
    { conversationId, reason, notice }: EscalationRequest,
  ): Promise<{ escalated: boolean }> {
    const { tx, restaurantId } = context;
    if (!(await this.lockOpen(context, conversationId))) {
      throw new SafeError('No hay una conversación abierta para escalar');
    }
    const { count } = await tx.conversation.updateMany({
      where: { restaurantId, id: conversationId, mode: 'bot' },
      data: {
        mode: 'human',
        escalationReason: reason,
        assignedStaffUserId: null,
        ...NO_TURN,
        updatedAt: this.clock.now(),
      },
    });
    if (count === 0) {
      return { escalated: false };
    }
    if (notice) {
      await this.outbox.enqueue(context, {
        conversationId,
        text: notice.text ?? DEFAULT_NOTICE,
        origin: notice.turn,
      });
    }
    await this.alerts.publish(context, { kind: 'conversation_escalated', conversationId });
    this.logger.info('La conversación pasó a una persona', {
      restaurant_id: restaurantId,
      conversation_id: conversationId,
      turn_id: notice?.turn.turnId,
      reason,
    });
    return { escalated: true };
  }

  async take(
    context: RestaurantContext,
    { conversationId, staffUserId }: StaffRequest,
  ): Promise<TakeOutcome> {
    const { tx, restaurantId } = context;
    const open = await this.lockOpen(context, conversationId);
    if (!open) {
      return { outcome: 'not_found' };
    }
    const { mode, assignedStaffUserId: holder } = open;
    if (mode === 'human' && holder !== null) {
      return holder === staffUserId
        ? { outcome: 'taken' }
        : { outcome: 'taken_by_other', staffUserId: holder };
    }
    // The lock keeps true what was just read; without it, this would fail instead of taking it from
    // somebody else. The reason stays: with the bot it was null already.
    await tx.conversation.update({
      where: {
        restaurantId_id: { restaurantId, id: conversationId },
        OR: [{ mode: 'bot' }, { assignedStaffUserId: null }],
      },
      data: {
        mode: 'human',
        assignedStaffUserId: staffUserId,
        ...NO_TURN,
        updatedAt: this.clock.now(),
      },
      select: { id: true },
    });
    await this.changed(context, conversationId);
    this.logger.info('Un encargado tomó la conversación', {
      restaurant_id: restaurantId,
      conversation_id: conversationId,
      staff_user_id: staffUserId,
    });
    return { outcome: 'taken' };
  }

  async release(
    context: RestaurantContext,
    { conversationId, staffUserId }: StaffRequest,
  ): Promise<ReleaseOutcome> {
    const { tx, restaurantId } = context;
    if (!(await this.lockOpen(context, conversationId))) {
      return { outcome: 'not_found' };
    }
    const now = this.clock.now();
    const { count } = await tx.conversation.updateMany({
      where: { restaurantId, id: conversationId, mode: 'human' },
      data: {
        mode: 'bot',
        escalationReason: null,
        assignedStaffUserId: null,
        ...NO_TURN,
        // Ready at once: there are no more messages to wait for.
        turnPendingSince: now,
        turnReadyAt: now,
        turnAttempts: 0,
        stalledTurns: 0,
        turnCount: 0,
        tokenCount: 0,
        updatedAt: now,
      },
    });
    if (count === 0) {
      return { outcome: 'already_with_bot' };
    }
    await this.changed(context, conversationId);
    this.logger.info('Un encargado devolvió la conversación al bot', {
      restaurant_id: restaurantId,
      conversation_id: conversationId,
      staff_user_id: staffUserId,
    });
    return { outcome: 'released' };
  }

  /**
   * Who has it cannot change until the transaction ends, so the answer is true even when the change
   * did nothing. It is the same lock as `Outbox.lockConversation`, which does not say if it is open.
   */
  private async lockOpen(
    { tx, restaurantId }: RestaurantContext,
    conversationId: string,
  ): Promise<LockedConversation | undefined> {
    const [open] = await tx.$queryRaw<LockedConversation[]>`
      SELECT mode, assigned_staff_user_id AS "assignedStaffUserId" FROM conversations
      WHERE restaurant_id = ${restaurantId}::uuid AND id = ${conversationId}::uuid
        AND closed_at IS NULL
      FOR NO KEY UPDATE`;
    return open;
  }

  private changed(context: RestaurantContext, conversationId: string): Promise<void> {
    return this.alerts.publish(context, { kind: 'conversation_changed', conversationId });
  }
}

function readReason(stored: string | null): EscalationReason | null {
  const reason = escalationReasonSchema.nullable().safeParse(stored);
  if (!reason.success) {
    throw new SafeError('La conversación tiene un motivo de escalamiento desconocido');
  }
  return reason.data;
}
