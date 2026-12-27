import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import type { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { FakeOutbox } from '../outbox/fake-outbox.js';
import type { Outbox } from '../outbox/outbox.js';
import {
  type Attention,
  Escalation,
  type EscalationRequest,
  type ReleaseOutcome,
  type StaffRequest,
  type TakeOutcome,
} from './escalation.js';

/** The part of the queue of turns that changing hands touches. */
export interface FakeTurns {
  pending: boolean;
  leased: boolean;
  attempts: number;
  stalledTurns: number;
  turnCount: number;
  tokenCount: number;
}

interface FakeConversation {
  restaurantId: string;
  closed: boolean;
  attention: Attention;
  turns: FakeTurns;
}

const IDLE: FakeTurns = {
  pending: false,
  leased: false,
  attempts: 0,
  stalledTurns: 0,
  turnCount: 0,
  tokenCount: 0,
};

/** In memory: it only knows the conversations that the test opens. */
export class FakeEscalation extends Escalation {
  private readonly conversations = new Map<string, FakeConversation>();
  private readonly outbox: Outbox;
  private readonly alerts: PanelAlerts;

  constructor({ outbox, alerts }: { outbox?: Outbox; alerts?: PanelAlerts } = {}) {
    super();
    this.alerts = alerts ?? new FakePanelAlerts();
    this.outbox = outbox ?? new FakeOutbox(this.alerts);
  }

  /** With the bot in charge. */
  open(restaurantId: string, conversationId: string, turns: FakeTurns = IDLE): void {
    this.conversations.set(conversationId, {
      restaurantId,
      closed: false,
      attention: { mode: 'bot' },
      turns: { ...turns },
    });
  }

  close(conversationId: string): void {
    this.known(conversationId).closed = true;
  }

  turnsOf(conversationId: string): FakeTurns {
    return { ...this.known(conversationId).turns };
  }

  attentionOf(context: RestaurantContext, conversationId: string): Promise<Attention | null> {
    const conversation = this.find(context, conversationId);
    return Promise.resolve(conversation ? { ...conversation.attention } : null);
  }

  async escalate(
    context: RestaurantContext,
    { conversationId, reason, notice }: EscalationRequest,
  ): Promise<{ escalated: boolean }> {
    const conversation = this.find(context, conversationId);
    if (!conversation || conversation.closed) {
      throw new Error('No hay una conversación abierta para escalar');
    }
    if (conversation.attention.mode === 'human') {
      return { escalated: false };
    }
    this.pause(conversation, { mode: 'human', reason, staffUserId: null });
    if (notice) {
      await this.outbox.enqueue(context, {
        conversationId,
        text: notice.text ?? 'Te va a atender una persona del restaurante.',
        origin: notice.turn,
      });
    }
    await this.alerts.publish(context, { kind: 'conversation_escalated', conversationId });
    return { escalated: true };
  }

  async take(
    context: RestaurantContext,
    { conversationId, staffUserId }: StaffRequest,
  ): Promise<TakeOutcome> {
    const conversation = this.find(context, conversationId);
    if (!conversation || conversation.closed) {
      return { outcome: 'not_found' };
    }
    const { attention } = conversation;
    if (attention.mode === 'human' && attention.staffUserId !== null) {
      return attention.staffUserId === staffUserId
        ? { outcome: 'taken' }
        : { outcome: 'taken_by_other', staffUserId: attention.staffUserId };
    }
    const reason = attention.mode === 'human' ? attention.reason : null;
    this.pause(conversation, { mode: 'human', reason, staffUserId });
    await this.alerts.publish(context, { kind: 'conversation_changed', conversationId });
    return { outcome: 'taken' };
  }

  async release(
    context: RestaurantContext,
    { conversationId }: StaffRequest,
  ): Promise<ReleaseOutcome> {
    const conversation = this.find(context, conversationId);
    if (!conversation || conversation.closed) {
      return { outcome: 'not_found' };
    }
    if (conversation.attention.mode === 'bot') {
      return { outcome: 'already_with_bot' };
    }
    conversation.attention = { mode: 'bot' };
    conversation.turns = { ...IDLE, pending: true };
    await this.alerts.publish(context, { kind: 'conversation_changed', conversationId });
    return { outcome: 'released' };
  }

  private pause(conversation: FakeConversation, attention: Attention): void {
    conversation.attention = attention;
    conversation.turns.pending = false;
    conversation.turns.leased = false;
  }

  private find({ restaurantId }: RestaurantContext, conversationId: string) {
    const conversation = this.conversations.get(conversationId);
    return conversation?.restaurantId === restaurantId ? conversation : undefined;
  }

  private known(conversationId: string): FakeConversation {
    const conversation = this.conversations.get(conversationId);
    if (!conversation) {
      throw new Error('La versión falsa no tiene esa conversación: ábrela con open()');
    }
    return conversation;
  }
}
