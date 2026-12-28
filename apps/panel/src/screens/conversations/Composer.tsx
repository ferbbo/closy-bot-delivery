import type { SubmitEvent } from 'react';

import { Button } from '../../components/ui/button.js';
import { Label } from '../../components/ui/label.js';
import { Textarea } from '../../components/ui/textarea.js';

/** What somebody is writing. The click is kept until the message is known to be sent. */
export interface Draft {
  text: string;
  clickId: string | null;
}

export const EMPTY_DRAFT: Draft = { text: '', clickId: null };

/** What Meta admits in a message. */
const TEXT_LIMIT = 4_096;

interface ComposerProps {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  isSending: boolean;
  acceptsText: boolean;
  onSend: () => Promise<void>;
}

export function Composer({ draft, onDraft, isSending, acceptsText, onSend }: ComposerProps) {
  const send = (event: SubmitEvent) => {
    event.preventDefault();
    void onSend();
  };
  return (
    <form className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={send}>
      {!acceptsText && (
        <p className="col-span-full rounded-lg bg-call px-4 py-2 font-semibold">
          Pasaron más de 24 horas desde su último mensaje: WhatsApp no le entrega lo que escribas.
          Llámalo.
        </p>
      )}
      <div className="grid gap-1">
        <Label htmlFor="chat-message">Mensaje para el cliente</Label>
        {/* It grows with what is written, and leaves the thread in sight. */}
        <Textarea
          id="chat-message"
          className="max-h-32 resize-none"
          maxLength={TEXT_LIMIT}
          required
          readOnly={isSending}
          value={draft.text}
          onChange={({ target }) => {
            // Another text is another message.
            onDraft({ text: target.value, clickId: null });
          }}
        />
      </div>
      <Button type="submit" disabled={isSending || draft.text.trim() === ''}>
        Enviar
      </Button>
    </form>
  );
}
