import { cn } from 'cn';
import { useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '../../components/ui/button.js';
import { PATHS } from '../../links.js';
import { useTellCount } from '../../nav-counts.js';
import type { ScreenProps } from '../../screens.js';
import { useRoute } from '../../shell/use-route.js';
import { Chat } from './Chat.js';
import { type Draft, EMPTY_DRAFT } from './Composer.js';
import { ConversationList } from './ConversationList.js';
import { isWaiting } from './format.js';
import { useConversations } from './use-chat.js';
import { useConversationCalls } from './use-conversation-calls.js';

/** It stays open behind the other screens, because it also sounds (D-151). */
export function ConversationsScreen({ id }: ScreenProps) {
  const isCurrent = useRoute().path === PATHS.conversations;
  const { data: conversations, problem, reload } = useConversations(isCurrent);
  const unattended = useConversationCalls(conversations, isCurrent);
  useTellCount(PATHS.conversations, unattended);
  // Here and not in the chat, which closes when a ticket takes them to the orders.
  const [drafts, setDrafts] = useState<Partial<Record<string, Draft>>>({});
  const waiting = (conversations ?? []).filter(
    (conversation) => isWaiting(conversation) || conversation.isUnreachable,
  ).length;

  return (
    <>
      {!isCurrent && unattended > 0 && <FloatingCall unattended={unattended} />}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 split:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div
          className={cn(
            'grid min-w-0 gap-3 wrap-anywhere',
            // With little width, one thing at a time: the list, or the chat.
            id !== null && 'max-split:hidden',
          )}
        >
          <h1>Conversaciones</h1>
          {problem !== null && (
            <p className="font-semibold text-destructive" role="alert">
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

/**
 * Below and to the left, because the one of the orders is above and their main button is to the
 * right. On a phone that button is as wide as the screen, so it goes over it, as high as the bar of
 * an order (`ActionBar`): only what scrolls is ever behind.
 */
function FloatingCall({ unattended }: { unattended: number }) {
  return createPortal(
    <div
      className="fixed bottom-42 left-1/2 z-10 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 rounded-lg shadow-lg split:bottom-3 split:left-34 split:translate-x-0"
      role="status"
    >
      <Button asChild variant="call">
        <a href={`#/${PATHS.conversations}`}>
          {unattended === 1
            ? 'Hay 1 conversación por atender'
            : `Hay ${unattended.toString()} conversaciones por atender`}
        </a>
      </Button>
    </div>,
    document.body,
  );
}
