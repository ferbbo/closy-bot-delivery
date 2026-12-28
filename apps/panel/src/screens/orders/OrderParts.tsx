import { formatPesos, type OrderStatus, type OrderView } from '../../api.js';
import type { OrderCard } from './api.js';
import { formatTime } from './format.js';
import type { Advance, OrderActions } from './use-order-actions.js';

const ADVANCE_LABELS: Record<Advance, string> = {
  confirmed: 'Aprobar',
  preparing: 'Empezar a preparar',
  on_the_way: 'Salió a domicilio',
  delivered: 'Marcar entregado',
};

const isAdvance = (status: OrderStatus): status is Advance => status in ADVANCE_LABELS;

/** What the kitchen prepares. The text of the customer is always shown as text (T-31). */
export function Items({ order, withPrices = false }: { order: OrderView; withPrices?: boolean }) {
  return (
    <ul className="order-items">
      {order.items.map(({ name, quantity, modifiers, notes, total }, index) => (
        <li key={index}>
          <p className="order-item">
            <span className="order-quantity">{quantity}</span> {name}
            {withPrices && <span className="order-price">{formatPesos(total)}</span>}
          </p>
          {modifiers.length > 0 && <p className="order-extra">{modifiers.join(', ')}</p>}
          {notes !== '' && <p className="order-notes">{notes}</p>}
        </li>
      ))}
    </ul>
  );
}

/** Why it calls, and the button that stops it on every tablet. */
export function TicketCall({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  const { order, ticket } = card;
  if (!ticket?.isCalling) {
    return null;
  }
  const { lastSeen, version } = ticket;
  return (
    <div className="order-call">
      <p>
        {lastSeen
          ? `Cambió después de que ${lastSeen.byName} la vio, a las ${formatTime(lastSeen.at)}`
          : 'Comanda nueva'}
      </p>
      <button
        type="button"
        disabled={actions.isSending}
        onClick={() => void actions.markSeen(order.id, version)}
      >
        Ya la vi
      </button>
    </div>
  );
}

/** The next step of the order, if there is one. The API says which (docs/contratos/lote-4.md). */
export function Advances({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  return card.order.staffMoves.filter(isAdvance).map((to) => (
    <button
      key={to}
      type="button"
      className="primary"
      disabled={actions.isSending}
      onClick={() => void actions.advance(card, to)}
    >
      {ADVANCE_LABELS[to]}
    </button>
  ));
}

export function Problem({ actions: { problem, forgetProblem } }: { actions: OrderActions }) {
  return (
    problem !== null && (
      <div className="order-problem" role="alert">
        <p>{problem}</p>
        <button type="button" onClick={forgetProblem}>
          Entendido
        </button>
      </div>
    )
  );
}

export const HOLD_LABELS: Record<NonNullable<OrderView['hold']>, string> = {
  large_order: 'Es un pedido grande: revísalo antes de aprobarlo.',
  prepayment: 'Espera el pago. Al marcarlo pagado se aprueba solo.',
};
