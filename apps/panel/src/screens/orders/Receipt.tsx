import { useEffect, useState } from 'react';

import { formatPesos } from '../../api.js';
import { Button } from '../../components/ui/button.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { usePanel } from '../../panel-context.js';
import type { ReceiptView } from './api.js';
import type { OrderActions } from './use-order-actions.js';

interface ReceiptProps {
  orderId: string;
  messageId: string;
  actions: OrderActions;
}

/** The image of the transfer. Its link expires, so each time it is shown asks for one (D-97). */
export function Receipt({ orderId, messageId, actions }: ReceiptProps) {
  const { api } = usePanel();
  const [receipt, setReceipt] = useState<ReceiptView | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isOver = false;
    api.get<ReceiptView>(`orders/${orderId}/receipt`).then(
      (answer) => {
        if (!isOver) {
          setReceipt(answer);
        }
      },
      () => {
        if (!isOver) {
          setHasFailed(true);
        }
      },
    );
    return () => {
      isOver = true;
    };
  }, [api, orderId, attempt]);

  if (hasFailed) {
    return (
      <div className="grid justify-items-start gap-2">
        <p role="alert">No se pudo mostrar el comprobante.</p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setReceipt(null);
            setHasFailed(false);
            setAttempt(attempt + 1);
          }}
        >
          Intentar otra vez
        </Button>
      </div>
    );
  }
  if (receipt === null) {
    return <p>Cargando el comprobante…</p>;
  }
  return (
    <div className="grid justify-items-start gap-2">
      {receipt.url === null ? (
        <p>La imagen del comprobante ya no está guardada. Búscala en el chat del cliente.</p>
      ) : (
        <img
          src={receipt.url}
          alt="Comprobante que envió el cliente"
          className="border"
          referrerPolicy="no-referrer"
          onError={() => {
            setHasFailed(true);
          }}
        />
      )}
      {receipt.assignableTo.length > 0 && (
        <div className="grid justify-items-start gap-2">
          <p>¿Es de otro pedido de este cliente?</p>
          {receipt.assignableTo.map(({ id, code, total, status }) => (
            <Button
              key={id}
              type="button"
              variant="outline"
              disabled={actions.isSending}
              onClick={() => void actions.assignReceipt(id, messageId)}
            >
              Pasar al {code} · {formatPesos(total)} · {ORDER_STATUS_LABELS[status]}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
