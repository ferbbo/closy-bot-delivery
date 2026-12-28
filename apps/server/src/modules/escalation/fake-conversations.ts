import { randomUUID } from 'node:crypto';

import type { Clock } from '../../platform/clock/clock.js';
import { THREAD_PAGE_SIZE } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import {
  Conversations,
  type ConversationSummary,
  type ThreadMessage,
  type ThreadPage,
} from './conversations.js';
import type { Escalation } from './escalation.js';

interface FakeThread {
  restaurantId: string;
  customer: ConversationSummary['customer'];
  isOpen: boolean;
  messages: ThreadMessage[];
}

/** What a test says of a message. The rest is filled in. */
export type FakeThreadMessage = Pick<ThreadMessage, 'author'> &
  Partial<Omit<ThreadMessage, 'id' | 'at' | 'author'>>;

/** In memory. Who attends each one is what its `Escalation` says, usually a `FakeEscalation`. */
export class FakeConversations extends Conversations {
  private readonly threads = new Map<string, FakeThread>();

  constructor(
    private readonly escalation: Escalation,
    private readonly clock: Clock,
  ) {
    super();
  }

  /** `FakeEscalation` has to open it too. */
  open(
    restaurantId: string,
    conversationId: string,
    customer: Omit<ConversationSummary['customer'], 'id'>,
  ): void {
    this.threads.set(conversationId, {
      restaurantId,
      customer: { id: randomUUID(), ...customer },
      isOpen: true,
      messages: [],
    });
  }

  close(conversationId: string): void {
    this.known(conversationId).isOpen = false;
  }

  /** At the time of its clock. */
  write(conversationId: string, message: FakeThreadMessage): string {
    const id = randomUUID();
    this.known(conversationId).messages.push({
      kind: 'text',
      text: null,
      staffUserId: null,
      delivery: message.author === 'customer' ? null : 'sent',
      hasFile: false,
      ...message,
      id,
      at: this.clock.now(),
    });
    return id;
  }

  async listForPanel(context: RestaurantContext): Promise<ConversationSummary[]> {
    const ids = [...this.threads.keys()];
    const all = await Promise.all(ids.map((id) => this.get(context, id)));
    return all
      .filter((summary) => summary !== null)
      .filter(
        ({ isOpen, attention, isUnreachable }) =>
          isOpen && (attention.mode === 'human' || isUnreachable),
      )
      .sort((one, other) => timeOf(other) - timeOf(one));
  }

  async get(
    context: RestaurantContext,
    conversationId: string,
  ): Promise<ConversationSummary | null> {
    const thread = this.find(context, conversationId);
    const attention = await this.escalation.attentionOf(context, conversationId);
    if (!thread || !attention) {
      return null;
    }
    const { customer, isOpen, messages } = thread;
    return structuredClone({
      id: conversationId,
      customer,
      attention,
      isOpen,
      lastCustomerMessageAt: messages.findLast(({ author }) => author === 'customer')?.at ?? null,
      lastMessage: messages.at(-1) ?? null,
      isUnreachable: messages.findLast(({ delivery }) => delivery !== null)?.delivery === 'failed',
    });
  }

  thread(
    context: RestaurantContext,
    conversationId: string,
    options?: { before: string },
  ): Promise<ThreadPage | null> {
    const messages = this.find(context, conversationId)?.messages;
    const end = options ? messages?.findIndex(({ id }) => id === options.before) : messages?.length;
    if (messages === undefined || end === undefined || end === -1) {
      return Promise.resolve(null);
    }
    const start = Math.max(0, end - THREAD_PAGE_SIZE);
    return Promise.resolve({
      messages: structuredClone(messages.slice(start, end)),
      hasOlder: start > 0,
    });
  }

  fileUrl({ restaurantId }: RestaurantContext, messageId: string): Promise<string | null> {
    const hasFile = [...this.threads.values()].some(
      (thread) =>
        thread.restaurantId === restaurantId &&
        thread.messages.some((message) => message.id === messageId && message.hasFile),
    );
    return Promise.resolve(hasFile ? `https://bucket.test/${messageId}` : null);
  }

  private find({ restaurantId }: RestaurantContext, conversationId: string) {
    const thread = this.threads.get(conversationId);
    return thread?.restaurantId === restaurantId ? thread : undefined;
  }

  private known(conversationId: string): FakeThread {
    const thread = this.threads.get(conversationId);
    if (!thread) {
      throw new Error('La versión falsa no tiene esa conversación: ábrela con open()');
    }
    return thread;
  }
}

function timeOf({ lastMessage }: ConversationSummary): number {
  return lastMessage?.at.getTime() ?? 0;
}
