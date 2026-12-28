import { conversationHref } from '../../links.js';
import { usePanel } from '../../panel-context.js';
import { formatTime } from '../orders/format.js';
import type { ConversationView } from './api.js';
import { attentionOf, isWaiting, nameOf, REASON_LABELS, summaryOf } from './format.js';

interface ConversationListProps {
  conversations: ConversationView[];
  openId: string | null;
}

/** First what nobody has, or did not arrive. The rest already has a person. */
export function ConversationList({ conversations, openId }: ConversationListProps) {
  const needsSomebody = (conversation: ConversationView) =>
    isWaiting(conversation) || conversation.attention.mode === 'bot';
  const groups = [
    { label: 'Por atender', items: conversations.filter(needsSomebody) },
    { label: 'Con una persona', items: conversations.filter((one) => !needsSomebody(one)) },
  ].filter(({ items }) => items.length > 0);

  if (groups.length === 0) {
    return <p>Ninguna necesita a una persona. El bot atiende las demás.</p>;
  }
  return groups.map(({ label, items }) => (
    <section key={label} aria-label={label}>
      <h2>
        {label} <span>{items.length}</span>
      </h2>
      <ul>
        {items.map((conversation) => (
          <li key={conversation.id}>
            <Item conversation={conversation} isOpen={conversation.id === openId} />
          </li>
        ))}
      </ul>
    </section>
  ));
}

function Item({ conversation, isOpen }: { conversation: ConversationView; isOpen: boolean }) {
  const { staff } = usePanel();
  const { id, attention, isUnreachable, lastMessage } = conversation;
  const isTaken = attention.mode === 'human' && attention.staff !== null;
  return (
    <a
      className={isWaiting(conversation) || isUnreachable ? 'conversation calling' : 'conversation'}
      href={conversationHref(id)}
      aria-current={isOpen ? 'true' : undefined}
    >
      <span className="conversation-name">
        <strong>{nameOf(conversation)}</strong>
        {lastMessage && <span>{formatTime(lastMessage.at)}</span>}
      </span>
      {isUnreachable && <span className="conversation-why">No le llegó el último mensaje</span>}
      {isWaiting(conversation) && attention.mode === 'human' && attention.reason && (
        <span className="conversation-why">{REASON_LABELS[attention.reason]}</span>
      )}
      {lastMessage && <span className="conversation-last">{summaryOf(lastMessage)}</span>}
      {isTaken && (
        <span className="conversation-who">
          {attentionOf(attention, staff.staffUserId)}
          {lastMessage?.author === 'customer' && <strong> · Espera respuesta</strong>}
        </span>
      )}
    </a>
  );
}
