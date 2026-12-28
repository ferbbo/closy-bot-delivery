import { useState } from 'react';

import { Notice } from '../../components/Notice.js';
import { Button } from '../../components/ui/button.js';
import { Card } from '../../components/ui/card.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { orderHref, PATHS } from '../../links.js';
import { ApiError, usePanel } from '../../panel-context.js';
import type { ChatView, ConversationConflict } from './api.js';
import { Composer, type Draft, EMPTY_DRAFT } from './Composer.js';
import { attentionOf, nameOf, REASON_LABELS } from './format.js';
import { Thread } from './Thread.js';
import { useChat } from './use-chat.js';

interface ChatProps {
  conversationId: string;
  /** How many need somebody. On a phone the list is not seen from here. */
  waiting: number;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  /** The list has to change too, even if the alert does not come. */
  onChange: () => Promise<void>;
}

/** The thread of a customer, whoever attends it: the orders link here too. */
export function Chat({ conversationId, waiting, draft, onDraft, onChange }: ChatProps) {
  const { api, staff } = usePanel();
  const { data: chat, problem: readProblem, reload, thread, readOlder } = useChat(conversationId);
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** Afterwards the screen reads everything again, done or not. */
  const send = async (work: () => Promise<unknown>): Promise<void> => {
    setIsSending(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      await Promise.all([reload(), onChange()]);
      setIsSending(false);
    }
  };

  const attend = (mode: 'human' | 'bot') =>
    send(() => api.send('PUT', `conversations/${conversationId}/attention`, { mode }));

  const write = () =>
    send(async () => {
      // The same one if it is sent again: the first time may have arrived (T-38).
      const clickId = draft.clickId ?? crypto.randomUUID();
      onDraft({ ...draft, clickId });
      const text = draft.text.trim();
      await api.send('POST', `conversations/${conversationId}/messages`, { clickId, text });
      onDraft(EMPTY_DRAFT);
    });

  const attention = chat?.conversation.attention;
  const isMine = attention?.mode === 'human' && attention.staff?.staffUserId === staff.staffUserId;

  return (
    // As tall as the screen, so that writing is always at hand. The menu takes more of a small one.
    <Card
      role="article"
      aria-label="Chat"
      className="h-[calc(100dvh-7rem)] min-h-104 min-w-0 px-4 wrap-anywhere max-[52rem]:h-[calc(100dvh-11rem)] max-[30rem]:h-[calc(100dvh-13.25rem)] max-[30rem]:min-h-136 max-[30rem]:gap-1.5 max-[30rem]:py-2"
    >
      <Button asChild variant="link" className="self-start px-0 min-[64.0625rem]:hidden">
        <a href={`#/${PATHS.conversations}`}>
          Volver a la lista{waiting > 0 && ` (${waiting.toString()} por atender)`}
        </a>
      </Button>
      {readProblem === 'not_found' && <p>Esa conversación no existe en este restaurante.</p>}
      {readProblem === 'no_answer' && (
        <p className="font-semibold text-destructive" role="alert">
          No se pudo leer la conversación. Sigue intentando solo.
        </p>
      )}
      {chat && (
        <>
          <ChatHeader chat={chat} isSending={isSending} attend={attend} />
          <Thread thread={thread} readOlder={readOlder} />
          {problem !== null && (
            <Notice
              onKnown={() => {
                setProblem(null);
              }}
            >
              {problem}
            </Notice>
          )}
          {isMine && chat.conversation.isOpen && (
            <Composer
              draft={draft}
              onDraft={onDraft}
              isSending={isSending}
              acceptsText={chat.conversation.acceptsText}
              onSend={write}
            />
          )}
        </>
      )}
    </Card>
  );
}

interface ChatHeaderProps {
  chat: ChatView;
  isSending: boolean;
  attend: (mode: 'human' | 'bot') => Promise<void>;
}

function ChatHeader({ chat: { conversation, orders }, isSending, attend }: ChatHeaderProps) {
  const { staff } = usePanel();
  const { attention, customer, isOpen, isUnreachable } = conversation;
  const isTaken = attention.mode === 'human' && attention.staff !== null;
  return (
    <header className="grid gap-1.5 max-[30rem]:gap-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-xl font-bold">{nameOf(conversation)}</h2>
        <Button asChild variant="link" className="px-0">
          <a href={`tel:+${customer.phone}`}>Llamar al +{customer.phone}</a>
        </Button>
      </div>
      {orders.length > 0 && (
        <ul className="flex flex-wrap gap-x-5" aria-label="Pedidos">
          {orders.map(({ id, code, status }) => (
            <li key={id}>
              <Button asChild variant="link" className="px-0">
                <a href={orderHref(id)}>
                  Pedido {code} · {ORDER_STATUS_LABELS[status]}
                </a>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {isUnreachable && (
        <p className="bg-call px-4 py-2 font-semibold">
          El último mensaje no le llegó, y no lo sabe. Llámalo.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {isOpen ? (
          <>
            <p>
              <strong>{attentionOf(attention, staff.staffUserId)}</strong>
              {attention.mode === 'human' && attention.reason && (
                <> · {REASON_LABELS[attention.reason]}</>
              )}
            </p>
            {isTaken ? (
              <Button
                type="button"
                variant="outline"
                disabled={isSending}
                onClick={() => void attend('bot')}
              >
                Devolver al bot
              </Button>
            ) : (
              <Button type="button" disabled={isSending} onClick={() => void attend('human')}>
                Tomar la conversación
              </Button>
            )}
          </>
        ) : (
          <p>Esta conversación ya se cerró. Si el cliente escribe, se abre otra.</p>
        )}
      </div>
    </header>
  );
}

function problemOf(error: unknown): string {
  const { status, body } = error instanceof ApiError ? error : { status: undefined, body: null };
  switch (status) {
    case 409: {
      const { code, chat } = body as ConversationConflict;
      const { attention } = chat.conversation;
      const holder = attention.mode === 'human' ? attention.staff?.name : undefined;
      return code === 'closed'
        ? 'No se hizo: esta conversación ya se cerró.'
        : `No se hizo: la tiene ${holder ?? 'otra persona'}.`;
    }
    case 404:
      return 'Esa conversación no se encontró. Revisa la lista.';
    case null:
      return 'El panel no respondió. Puedes intentar otra vez: un mensaje no sale dos veces.';
    default:
      return 'El panel tuvo un problema. Intenta otra vez en un minuto.';
  }
}
