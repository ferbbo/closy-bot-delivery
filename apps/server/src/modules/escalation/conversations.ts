import type { RestaurantContext } from '../../platform/database/database.js';
import type {
  MessageAuthor,
  MessageKind,
  OutboxStatus,
} from '../../platform/database/generated/enums.js';
import type { Attention } from './escalation.js';

export interface ConversationSummary {
  id: string;
  /** Texts of the customer are data: whoever shows them escapes them (T-31). */
  customer: { id: string; name: string | null; phone: string };
  attention: Attention;
  /** A closed one can be read, but neither taken nor written to. */
  isOpen: boolean;
  /** Meta only delivers a free text within 24 hours of it. Null if they never wrote. */
  lastCustomerMessageAt: Date | null;
  lastMessage: ThreadMessage | null;
  /**
   * The last message sent to them failed for good, so they are waiting without knowing it: somebody
   * has to call them (F-19). It is over when a later message goes out.
   */
  isUnreachable: boolean;
}

export interface ThreadMessage {
  id: string;
  author: MessageAuthor;
  kind: MessageKind;
  /** What was written, or the transcription of a voice note. Null if there is none. */
  text: string | null;
  at: Date;
  /** Who of the panel wrote it. */
  staffUserId: string | null;
  /** Null in the messages of the customer. */
  delivery: OutboxStatus | null;
  /**
   * If `fileUrl` can open its image or its audio. An image that arrives with a person in charge is
   * not downloaded, so it has none.
   */
  hasFile: boolean;
}

export interface ThreadPage {
  /** From the oldest. */
  messages: ThreadMessage[];
  hasOlder: boolean;
}

/**
 * What the panel reads of the conversations (F-11, F-24). It changes nothing: taking and giving
 * back is of `Escalation`, and writing, of `Outbox`.
 */
export abstract class Conversations {
  /**
   * The open ones that need somebody: those with a person in charge, or waiting for one, and the
   * unreachable. From the one with the newest message.
   */
  abstract listForPanel(context: RestaurantContext): Promise<ConversationSummary[]>;

  /** Any of them, also closed or with the bot. Null if this restaurant has no such conversation. */
  abstract get(
    context: RestaurantContext,
    conversationId: string,
  ): Promise<ConversationSummary | null>;

  /**
   * The last `THREAD_PAGE_SIZE` messages, or the ones just before a message already read. Null if
   * this restaurant has no such conversation, or if that message is not in it.
   */
  abstract thread(
    context: RestaurantContext,
    conversationId: string,
    options?: { before: string },
  ): Promise<ThreadPage | null>;

  /** A link that expires. Null if it has no file, or if it is of another restaurant (T-36). */
  abstract fileUrl(context: RestaurantContext, messageId: string): Promise<string | null>;
}
