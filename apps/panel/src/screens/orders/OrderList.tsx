import { cn } from 'cn';

import { formatPesos } from '../../api.js';
import { Badge } from '../../components/ui/badge.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { orderHref } from '../../links.js';
import type { OrderCard } from './api.js';
import { callOf, PaymentBadge, SeenButton, waitClassOf } from './OrderParts.js';
import type { OrderActions } from './use-order-actions.js';
import type { Wait } from './wait.js';

interface OrderListProps {
  cards: OrderCard[];
  waitOf: (card: OrderCard) => Wait;
  openId: string | null;
  actions: OrderActions;
}

/** Every order in a glance: how long it has waited, for whom it is and what it lacks. */
export function OrderList({ cards, waitOf, openId, actions }: OrderListProps) {
  return (
    <ul className="grid gap-2">
      {cards.map((card) => (
        <li key={card.order.id}>
          <Row
            card={card}
            wait={waitOf(card)}
            isOpen={card.order.id === openId}
            actions={actions}
          />
        </li>
      ))}
    </ul>
  );
}

interface RowProps {
  card: OrderCard;
  wait: Wait;
  isOpen: boolean;
  actions: OrderActions;
}

function Row({ card, wait, isOpen, actions }: RowProps) {
  const { order } = card;
  const call = callOf(card);
  const units = order.items.reduce((sum, { quantity }) => sum + quantity, 0);
  return (
    <article
      aria-label={`Pedido ${order.code}`}
      className={cn(
        'relative flex overflow-hidden rounded-xl bg-card has-[a:focus-visible]:outline-3 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-ring',
        call !== null && 'bg-foreground text-white',
        isOpen && 'ring-3 ring-primary',
      )}
    >
      <p
        className={cn(
          'flex w-17 flex-none flex-col items-center justify-center text-sm leading-tight font-bold',
          waitClassOf(card, wait),
        )}
      >
        <span className="text-2xl leading-none font-extrabold">{wait.amount}</span>
        {wait.unit}
      </p>
      <div className="grid min-w-0 flex-1 gap-1 px-3 py-2.5">
        <p className="flex items-baseline justify-between gap-2 font-bold">
          <a
            href={orderHref(order.id)}
            aria-current={isOpen ? 'true' : undefined}
            // All of the row opens it.
            className="text-xl leading-tight font-extrabold outline-none after:absolute after:inset-0"
          >
            {order.code}
          </a>
          {formatPesos(order.total)}
        </p>
        <p className="truncate">
          {order.customer.name ?? 'Cliente sin nombre'}, {units}{' '}
          {units === 1 ? 'producto' : 'productos'}
        </p>
        <p className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{ORDER_STATUS_LABELS[order.status]}</Badge>
          <PaymentBadge order={order} />
        </p>
        {call !== null && (
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="font-extrabold text-call">{call}</p>
            <SeenButton card={card} actions={actions} className="relative z-1" />
          </div>
        )}
      </div>
    </article>
  );
}
