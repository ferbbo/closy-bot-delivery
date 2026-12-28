import { type SubmitEvent, useState } from 'react';

import { formatPesos, type OrderView } from '../../api.js';
import { conversationHref, PATHS } from '../../links.js';
import { MarkPaid } from '../payments/MarkPaid.js';
import type { OrderCard } from './api.js';
import { formatMoment, lastChangeOf, paymentOf } from './format.js';
import { Advances, HOLD_LABELS, Items, Problem, TicketCall } from './OrderParts.js';
import { Receipt } from './Receipt.js';
import { useLiveRead } from './use-live-read.js';
import { type OrderActions, type Stop, useOrderActions } from './use-order-actions.js';

interface OrderDetailProps {
  orderId: string;
  /** The board has to change too, even if the alert does not come. */
  onChange: () => Promise<void>;
}

/** One order, however old: other screens link here. */
export function OrderDetail({ orderId, onChange }: OrderDetailProps) {
  const { data: card, problem, reload } = useLiveRead<OrderCard>(`orders/${orderId}`);
  const actions = useOrderActions(() => Promise.all([reload(), onChange()]));

  return (
    <div className="order-detail">
      <a className="button" href={`#/${PATHS.orders}`}>
        Volver a los pedidos
      </a>
      <Problem actions={actions} />
      {problem === 'not_found' && <p>Ese pedido no existe en este restaurante.</p>}
      {problem === 'no_answer' && (
        <p className="problem" role="alert">
          No se pudo leer el pedido. Sigue intentando solo.
        </p>
      )}
      {card && <Order card={card} actions={actions} />}
    </div>
  );
}

function Order({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  const { order } = card;
  const { customer, payment } = order;
  return (
    <>
      <header>
        <h2>Pedido {order.code}</h2>
        <p>{lastChangeOf(order)}</p>
      </header>
      <div className="order-sheets">
        <section className="order" aria-label="Comanda">
          <TicketCall card={card} actions={actions} />
          {order.hold && <p className="order-hold">{HOLD_LABELS[order.hold]}</p>}
          <Items order={order} withPrices />
          <dl className="order-sums">
            <dt>Subtotal</dt>
            <dd>{formatPesos(order.subtotal)}</dd>
            <dt>Domicilio</dt>
            <dd>{formatPesos(order.deliveryFee)}</dd>
            <dt>Total</dt>
            <dd>
              <strong>{formatPesos(order.total)}</strong>
            </dd>
          </dl>
          <footer>
            <Advances card={card} actions={actions} />
          </footer>
          <Stops order={order} actions={actions} />
        </section>
        <div className="order-side">
          <section className="order" aria-label="Cliente">
            <h3>{customer.name ?? 'Cliente sin nombre'}</h3>
            <p className="order-address">{order.address}</p>
            <p>Pidió el {formatMoment(order.createdAt)}</p>
            <footer>
              <a className="button" href={`tel:+${customer.phone}`}>
                Llamar al +{customer.phone}
              </a>
              <a className="button" href={conversationHref(order.conversationId)}>
                Abrir el chat
              </a>
            </footer>
          </section>
          <section className="order" aria-label="Pago">
            <h3>Pago</h3>
            <p>{paymentOf(order)}</p>
            <MarkPaid order={order} />
            {payment.receiptMessageId !== null && (
              <Receipt
                key={payment.receiptMessageId}
                orderId={order.id}
                messageId={payment.receiptMessageId}
                actions={actions}
              />
            )}
          </section>
        </div>
      </div>
    </>
  );
}

const STOP_LABELS: Record<Stop, string> = {
  rejected: 'Rechazar el pedido',
  cancelled: 'Cancelar el pedido',
};

/** Ending an order early cannot be undone: it takes two steps, and a reason. */
function Stops({ order, actions }: { order: OrderView; actions: OrderActions }) {
  const [chosen, setChosen] = useState<Stop | null>(null);
  const [reason, setReason] = useState('');
  const stops = (['rejected', 'cancelled'] as const).filter((to) => order.staffMoves.includes(to));

  if (chosen === null || !stops.includes(chosen)) {
    return (
      <footer>
        {stops.map((to) => (
          <button
            key={to}
            type="button"
            className="stop"
            disabled={actions.isSending}
            onClick={() => {
              setChosen(to);
            }}
          >
            {STOP_LABELS[to]}
          </button>
        ))}
      </footer>
    );
  }

  const stop = async (event: SubmitEvent) => {
    event.preventDefault();
    if (await actions.stop(order, chosen, reason)) {
      setChosen(null);
    }
  };
  return (
    <form className="order-stop" onSubmit={(event) => void stop(event)}>
      <label>
        Motivo. El cliente lo lee en WhatsApp.
        <textarea
          rows={2}
          maxLength={200}
          required
          autoFocus
          value={reason}
          onChange={({ target }) => {
            setReason(target.value);
          }}
        />
      </label>
      {order.payment.status === 'paid' && (
        <p>Este pedido ya está pagado: la devolución la hace el restaurante.</p>
      )}
      <footer>
        <button type="submit" className="stop" disabled={actions.isSending || reason.trim() === ''}>
          {STOP_LABELS[chosen]}
        </button>
        <button
          type="button"
          onClick={() => {
            setChosen(null);
          }}
        >
          Dejarlo como está
        </button>
      </footer>
    </form>
  );
}
