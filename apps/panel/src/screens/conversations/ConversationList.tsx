import { cn } from 'cn';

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
    <section key={label} className="grid gap-3" aria-label={label}>
      <h2 className="flex justify-between border-b-3 border-foreground pb-1 text-xl font-bold">
        {label} <span>{items.length}</span>
      </h2>
      <ul className="grid gap-2">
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
      className={cn(
        'grid gap-0.5 rounded-xl border-l-8 border-transparent bg-card px-4 py-2.5 aria-[current]:outline-3 aria-[current]:outline-primary',
        (isWaiting(conversation) || isUnreachable) && 'border-l-call',
      )}
      href={conversationHref(id)}
      aria-current={isOpen ? 'true' : undefined}
    >
      <span className="flex justify-between gap-3">
        <strong>{nameOf(conversation)}</strong>
        {lastMessage && (
          <span className="flex-none text-muted-foreground">{formatTime(lastMessage.at)}</span>
        )}
      </span>
      {isUnreachable && <span className="font-semibold">No le llegó el último mensaje</span>}
      {isWaiting(conversation) && attention.mode === 'human' && attention.reason && (
        <span className="font-semibold">{REASON_LABELS[attention.reason]}</span>
      )}
      {lastMessage && (
        <span className="truncate text-muted-foreground">{summaryOf(lastMessage)}</span>
      )}
      {isTaken && (
        <span className="text-muted-foreground">
          {attentionOf(attention, staff.staffUserId)}
          {lastMessage?.author === 'customer' && <strong> · Espera respuesta</strong>}
        </span>
      )}
    </a>
  );
}
