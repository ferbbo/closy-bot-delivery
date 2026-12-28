import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useLive } from '../../panel-context.js';
import { chime } from '../orders/chime.js';
import type { ConversationView } from './api.js';
import { isWaiting } from './format.js';

const waitingKey = (id: string) => `waiting:${id}`;
const unreachableKey = (id: string) => `unreachable:${id}`;

/**
 * Sounds once for each conversation that waits for a person, or whose message did not arrive. As
 * with the orders, it is by how they are and not by their alert, which may be lost (D-162).
 * Returns how many to announce: the ones that nobody has taken, seen or not, and the unreachable
 * that this tablet has not shown.
 */
export function useConversationCalls(
  conversations: ConversationView[] | null,
  isListSeen: boolean,
): number {
  // It keeps the sound open. The orders say when the browser blocks it.
  useSyncExternalStore(chime.subscribe, chime.isBlocked);
  const heard = useRef(new Set<string>());
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());

  useLive((event) => {
    if (event.kind !== 'alert') {
      return;
    }
    // It was already like this, and it happened again: a second message that did not arrive.
    if (event.alert.kind === 'conversation_escalated') {
      heard.current.delete(waitingKey(event.alert.conversationId));
    }
    if (event.alert.kind === 'outbox_message_failed') {
      heard.current.delete(unreachableKey(event.alert.conversationId));
    }
  });

  useEffect(() => {
    const news = (conversations ?? []).flatMap(newsOf);
    if (news.some((key) => !heard.current.has(key))) {
      chime.ring();
    }
    heard.current = new Set(news);
    if (isListSeen) {
      setShown(new Set(news));
    }
  }, [conversations, isListSeen]);

  return (conversations ?? []).filter(
    (conversation) =>
      isWaiting(conversation) ||
      (conversation.isUnreachable && !shown.has(unreachableKey(conversation.id))),
  ).length;
}

function newsOf(conversation: ConversationView): string[] {
  const { id, isUnreachable } = conversation;
  return [
    ...(isWaiting(conversation) ? [waitingKey(id)] : []),
    ...(isUnreachable ? [unreachableKey(id)] : []),
  ];
}
