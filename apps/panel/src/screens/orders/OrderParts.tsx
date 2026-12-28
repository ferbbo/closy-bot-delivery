import type { ReactNode } from 'react';

import { formatPesos, type OrderStatus, type OrderView } from '../../api.js';
import { Alert } from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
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
    <ul className="grid gap-2">
      {order.items.map(({ name, quantity, modifiers, notes, total }, index) => (
        <li key={index}>
          <p className="flex gap-2 text-xl leading-tight font-bold">
            <span className="min-w-6">{quantity}</span> {name}
            {withPrices && (
              <span className="ml-auto text-base font-normal">{formatPesos(total)}</span>
            )}
          </p>
          {modifiers.length > 0 && <p className="pl-8">{modifiers.join(', ')}</p>}
          {notes !== '' && (
            // What goes wrong when nobody reads it.
            <p className="pl-8 underline decoration-call decoration-4 underline-offset-4">
              {notes}
            </p>
          )}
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
    <div className="flex flex-wrap items-center justify-between gap-2 bg-call px-4 py-2 font-bold text-call-foreground">
      <p>
        {lastSeen
          ? `Cambió después de que ${lastSeen.byName} la vio, a las ${formatTime(lastSeen.at)}`
          : 'Comanda nueva'}
      </p>
      <Button
        type="button"
        variant="call"
        disabled={actions.isSending}
        onClick={() => void actions.markSeen(order.id, version)}
      >
        Ya la vi
      </Button>
    </div>
  );
}

/** The next step of the order, if there is one. The API says which (docs/contratos/lote-4.md). */
export function Advances({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  return card.order.staffMoves.filter(isAdvance).map((to) => (
    <Button
      key={to}
      type="button"
      className="flex-auto"
      disabled={actions.isSending}
      onClick={() => void actions.advance(card, to)}
    >
      {ADVANCE_LABELS[to]}
    </Button>
  ));
}

export function Problem({ actions: { problem, forgetProblem } }: { actions: OrderActions }) {
  return problem !== null && <Notice onKnown={forgetProblem}>{problem}</Notice>;
}

/** Something that somebody has to know, until they say that they do. */
export function Notice({ children, onKnown }: { children: ReactNode; onKnown: () => void }) {
  return (
    <Alert
      variant="destructive"
      className="flex flex-wrap items-center justify-between font-semibold"
    >
      <p>{children}</p>
      <Button type="button" variant="outline" onClick={onKnown}>
        Entendido
      </Button>
    </Alert>
  );
}

export const HOLD_LABELS: Record<NonNullable<OrderView['hold']>, string> = {
  large_order: 'Es un pedido grande: revísalo antes de aprobarlo.',
  prepayment: 'Espera el pago. Al marcarlo pagado se aprueba solo.',
};
