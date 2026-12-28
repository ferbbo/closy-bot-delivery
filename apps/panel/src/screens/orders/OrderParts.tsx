import { cn } from 'cn';

import { formatPesos, type OrderStatus, type OrderView } from '../../api.js';
import { Notice } from '../../components/Notice.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import type { OrderCard } from './api.js';
import { formatTime, paymentStateOf } from './format.js';
import type { Advance, OrderActions } from './use-order-actions.js';
import type { Pace, Wait } from './wait.js';

interface PartProps {
  card: OrderCard;
  actions: OrderActions;
}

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
    <ul className={cn('grid gap-2.5', withPrices && 'divide-y *:pb-2.5')}>
      {order.items.map(({ name, quantity, modifiers, notes, total }, index) => (
        <li key={index}>
          <p className="flex items-baseline gap-2.5 text-lg leading-tight font-bold">
            <span className="min-w-6 flex-none text-xl font-extrabold">{quantity}</span> {name}
            {withPrices && (
              <span className="ml-auto text-base font-normal">{formatPesos(total)}</span>
            )}
          </p>
          {modifiers.length > 0 && (
            <p className="pl-8.5 text-muted-foreground">{modifiers.join(', ')}</p>
          )}
          {notes !== '' && (
            // What goes wrong when nobody reads it.
            <p className="ml-8.5 w-fit rounded-md bg-call-soft px-2 py-0.5 font-bold">{notes}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Why it calls: it is new, or it changed after somebody saw it. */
export function callOf({ ticket }: OrderCard): string | null {
  if (!ticket?.isCalling) {
    return null;
  }
  return ticket.lastSeen
    ? `Cambió después de que ${ticket.lastSeen.byName} la vio, a las ${formatTime(ticket.lastSeen.at)}`
    : 'Comanda nueva';
}

/** Stops the call on every tablet. Nothing if it does not call. */
export function SeenButton({
  card: { order, ticket },
  actions,
  className,
}: PartProps & { className?: string }) {
  return (
    ticket?.isCalling && (
      <Button
        type="button"
        variant="call"
        className={className}
        disabled={actions.isSending}
        onClick={() => void actions.markSeen(order.id, ticket.version)}
      >
        Ya la vi
      </Button>
    )
  );
}

/** The next step of the order, if there is one. The API says which (docs/contratos/lote-4.md). */
export function Advances({ card, actions, className }: PartProps & { className?: string }) {
  return card.order.staffMoves.filter(isAdvance).map((to) => (
    <Button
      key={to}
      type="button"
      className={cn('flex-auto', className)}
      disabled={actions.isSending}
      onClick={() => void actions.advance(card, to)}
    >
      {ADVANCE_LABELS[to]}
    </Button>
  ));
}

const PAYMENT_VARIANTS = { pending: 'owed', receipt_received: 'call', paid: 'settled' } as const;

export function PaymentBadge({ order: { payment } }: { order: OrderView }) {
  return <Badge variant={PAYMENT_VARIANTS[payment.status]}>{paymentStateOf(payment)}</Badge>;
}

const PACE_CLASSES: Record<Pace, string> = {
  calm: 'bg-muted',
  slow: 'bg-slow',
  late: 'bg-destructive text-white',
};

/** The color of the wait, or of the call while nobody has seen the ticket. */
export const waitClassOf = (card: OrderCard, { pace }: Wait): string =>
  card.ticket?.isCalling ? 'bg-call text-call-foreground' : PACE_CLASSES[pace];

export function Problem({ actions: { problem, forgetProblem } }: { actions: OrderActions }) {
  return problem !== null && <Notice onKnown={forgetProblem}>{problem}</Notice>;
}

export const HOLD_LABELS: Record<NonNullable<OrderView['hold']>, string> = {
  large_order: 'Es un pedido grande: revísalo antes de aprobarlo.',
  prepayment: 'Espera el pago. Al marcarlo pagado se aprueba solo.',
};
