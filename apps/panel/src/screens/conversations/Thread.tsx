import { useState } from 'react';

import { formatTime } from '../orders/format.js';
import type { ThreadMessageView, ThreadPageView } from './api.js';
import { DELIVERY_LABELS, formatDay, KIND_LABELS } from './format.js';
import { MessageFile } from './MessageFile.js';

interface ThreadProps {
  thread: ThreadPageView;
  readOlder: () => Promise<void>;
}

/** What everyone wrote, always as text (T-31). Its styles keep the newest one in sight. */
export function Thread({ thread: { messages, hasOlder }, readOlder }: ThreadProps) {
  const [state, setState] = useState<'idle' | 'reading' | 'failed'>('idle');

  const read = async () => {
    setState('reading');
    try {
      await readOlder();
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  return (
    <div className="thread" role="log" aria-label="Mensajes" tabIndex={0}>
      <div className="thread-messages">
        {hasOlder && (
          <button type="button" disabled={state === 'reading'} onClick={() => void read()}>
            Ver mensajes anteriores
          </button>
        )}
        {state === 'failed' && (
          <p className="problem" role="alert">
            No se pudieron leer. Intenta otra vez.
          </p>
        )}
        {messages.length === 0 && <p>Todavía no hay mensajes.</p>}
        {messages.map((message, index) => {
          const day = formatDay(message.at);
          const previous = messages[index - 1];
          const isNewDay = !previous || formatDay(previous.at) !== day;
          return (
            <div key={message.id} className="thread-entry">
              {isNewDay && <p className="thread-day">{day}</p>}
              <Message message={message} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const AUTHOR_LABELS = { customer: 'Cliente', bot: 'Bot', staff: 'Encargado' } as const;

function Message({ message }: { message: ThreadMessageView }) {
  const { id, author, kind, text, at, staffName, delivery, hasFile } = message;
  return (
    <div className={`message from-${author}`}>
      <p className="message-author">{staffName ?? AUTHOR_LABELS[author]}</p>
      {kind !== 'text' && <p className="message-kind">{KIND_LABELS[kind]}</p>}
      {hasFile && <MessageFile messageId={id} isImage={kind === 'image'} />}
      {kind === 'image' && !hasFile && <p>No se guardó: el panel no puede mostrarla.</p>}
      {text !== null && <p className="message-text">{text}</p>}
      <p className={delivery === 'failed' ? 'message-when problem' : 'message-when'}>
        {formatTime(at)}
        {delivery && ` · ${DELIVERY_LABELS[delivery]}`}
      </p>
    </div>
  );
}
