import type { SubmitEvent } from 'react';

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
    <form className="composer" onSubmit={send}>
      {!acceptsText && (
        <p className="chat-warning">
          Pasaron más de 24 horas desde su último mensaje: WhatsApp no le entrega lo que escribas.
          Llámalo.
        </p>
      )}
      <label>
        Mensaje para el cliente
        <textarea
          rows={2}
          maxLength={TEXT_LIMIT}
          required
          readOnly={isSending}
          value={draft.text}
          onChange={({ target }) => {
            // Another text is another message.
            onDraft({ text: target.value, clickId: null });
          }}
        />
      </label>
      <button type="submit" className="primary" disabled={isSending || draft.text.trim() === ''}>
        Enviar
      </button>
    </form>
  );
}
