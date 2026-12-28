import { useState } from 'react';
import { createPortal } from 'react-dom';

import { PATHS } from '../../links.js';
import type { ScreenProps } from '../../screens.js';
import { useRoute } from '../../shell/use-route.js';
import { Chat } from './Chat.js';
import { type Draft, EMPTY_DRAFT } from './Composer.js';
import { ConversationList } from './ConversationList.js';
import './conversations.css';
import { isWaiting } from './format.js';
import { useConversations } from './use-chat.js';
import { useConversationCalls } from './use-conversation-calls.js';

/** It stays open behind the other screens, because it also sounds (D-151). */
export function ConversationsScreen({ id }: ScreenProps) {
  const isCurrent = useRoute().path === PATHS.conversations;
  const { data: conversations, problem, reload } = useConversations(isCurrent);
  const unattended = useConversationCalls(conversations, isCurrent);
  // Here and not in the chat, which closes when a ticket takes them to the orders.
  const [drafts, setDrafts] = useState<Partial<Record<string, Draft>>>({});
  const waiting = (conversations ?? []).filter(
    (conversation) => isWaiting(conversation) || conversation.isUnreachable,
  ).length;

  return (
    <>
      {!isCurrent && unattended > 0 && <FloatingCall unattended={unattended} />}
      <div className={id === null ? 'conversations' : 'conversations has-chat'}>
        <div className="conversation-list">
          <h1>Conversaciones</h1>
          {problem !== null && (
            <p className="problem" role="alert">
              No se pudieron leer las conversaciones. Sigue intentando solo.
            </p>
          )}
          {conversations && <ConversationList conversations={conversations} openId={id} />}
        </div>
        {id !== null && (
          <Chat
            key={id}
            conversationId={id}
            waiting={waiting}
            draft={drafts[id] ?? EMPTY_DRAFT}
            onDraft={(draft) => {
              setDrafts((current) => ({ ...current, [id]: draft }));
            }}
            onChange={reload}
          />
        )}
      </div>
    </>
  );
}

/** Below, because the one of the orders is above. */
function FloatingCall({ unattended }: { unattended: number }) {
  return createPortal(
    <div className="conversation-call" role="status">
      <a href={`#/${PATHS.conversations}`}>
        {unattended === 1
          ? 'Hay 1 conversación por atender'
          : `Hay ${unattended.toString()} conversaciones por atender`}
      </a>
    </div>,
    document.body,
  );
}
