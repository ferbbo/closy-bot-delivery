import type { EscalationReason } from '../../modules/escalation/escalation-reason.js';
import type {
  MessageAuthor,
  MessageKind,
  OrderStatus,
  OutboxStatus,
} from '../../platform/database/generated/enums.js';

/** A conversation as the list and the chat show it. The dates are ISO texts. */
export interface ConversationView {
  id: string;
  /** Everything the customer wrote is data: the web never shows it as HTML (T-31). */
  customer: { name: string | null; phone: string };
  attention: AttentionView;
  /** A closed one can be read, but neither taken nor written to. */
  isOpen: boolean;
  /** Meta still delivers a free text to them: 24 hours after they wrote, it refuses it (P-12). */
  acceptsText: boolean;
  /** The last message did not reach them, and they do not know: somebody has to call (F-19). */
  isUnreachable: boolean;
  lastMessage: ThreadMessageView | null;
}

export type AttentionView =
  | { mode: 'bot' }
  | {
      mode: 'human';
      /** Null when a person took it on their own. */
      reason: EscalationReason | null;
      /** Null while nobody has taken it. */
      staff: { staffUserId: string; name: string } | null;
    };

export interface ThreadMessageView {
  id: string;
  author: MessageAuthor;
  kind: MessageKind;
  /** What was written, or the transcription of a voice note. */
  text: string | null;
  at: string;
  /** Who of the panel wrote it. */
  staffName: string | null;
  /** Null in the messages of the customer. */
  delivery: OutboxStatus | null;
  hasFile: boolean;
}

export interface ThreadPageView {
  /** From the oldest. */
  messages: ThreadMessageView[];
  hasOlder: boolean;
}

/** An open chat: the conversation with its last messages, and the orders that came out of it. */
export interface ChatView {
  conversation: ConversationView;
  thread: ThreadPageView;
  /** From the newest. */
  orders: { id: string; code: string; status: OrderStatus }[];
}

export interface FileView {
  /** It expires in 5 minutes. */
  url: string;
}

/** Body of a 409. It brings the chat as it is now, with who has it. */
export interface ConversationConflict {
  code: 'taken_by_other' | 'closed';
  chat: ChatView;
}
