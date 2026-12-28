import { cn } from 'cn';
import { useState } from 'react';

import { Button } from '../../components/ui/button.js';
import { formatTime } from '../orders/format.js';
import type { ThreadMessageView, ThreadPageView } from './api.js';
import { DELIVERY_LABELS, formatDay, KIND_LABELS } from './format.js';
import { MessageFile } from './MessageFile.js';

interface ThreadProps {
  thread: ThreadPageView;
  readOlder: () => Promise<void>;
}

/** What everyone wrote, always as text (T-31). */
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
    // Upside down on purpose: it stays at the newest one, and reading older ones moves nothing.
    <div
      className="flex min-h-36 flex-[1_1_0] flex-col-reverse overflow-y-auto border-y bg-background"
      role="log"
      aria-label="Mensajes"
      tabIndex={0}
    >
      <div className="mb-auto grid justify-items-center gap-2 p-3">
        {hasOlder && (
          <Button
            type="button"
            variant="outline"
            disabled={state === 'reading'}
            onClick={() => void read()}
          >
            Ver mensajes anteriores
          </Button>
        )}
        {state === 'failed' && (
          <p className="font-semibold text-destructive" role="alert">
            No se pudieron leer. Intenta otra vez.
          </p>
        )}
        {messages.length === 0 && <p>Todavía no hay mensajes.</p>}
        {messages.map((message, index) => {
          const day = formatDay(message.at);
          const previous = messages[index - 1];
          const isNewDay = !previous || formatDay(previous.at) !== day;
          return (
            <div key={message.id} className="grid w-full gap-2">
              {isNewDay && <p className="justify-self-center text-muted-foreground">{day}</p>}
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
    <div
      data-slot="message"
      className={cn(
        'grid max-w-[min(36rem,85%)] justify-items-start gap-1 rounded-md bg-card px-3 py-2',
        author !== 'customer' && 'justify-self-end border',
        author === 'staff' && 'border-primary',
      )}
    >
      <p className="text-[0.9375rem] font-bold">{staffName ?? AUTHOR_LABELS[author]}</p>
      {kind !== 'text' && <p className="italic">{KIND_LABELS[kind]}</p>}
      {hasFile && <MessageFile messageId={id} isImage={kind === 'image'} />}
      {kind === 'image' && !hasFile && <p>No se guardó: el panel no puede mostrarla.</p>}
      {text !== null && (
        <p data-slot="message-text" className="whitespace-pre-wrap">
          {text}
        </p>
      )}
      <p
        className={cn(
          'text-[0.9375rem]',
          delivery === 'failed' ? 'font-semibold text-destructive' : 'text-muted-foreground',
        )}
      >
        {formatTime(at)}
        {delivery && ` · ${DELIVERY_LABELS[delivery]}`}
      </p>
    </div>
  );
}
