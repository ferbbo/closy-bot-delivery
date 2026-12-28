import { cn } from 'cn';

import { formatPesos } from '../../api.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardFooter } from '../../components/ui/card.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { orderHref } from '../../links.js';
import type { OrderCard } from './api.js';
import { formatTime, promisedPaymentOf } from './format.js';
import {
  Advances,
  callOf,
  HOLD_LABELS,
  Items,
  PaymentBadge,
  SeenButton,
  waitClassOf,
} from './OrderParts.js';
import type { OrderActions } from './use-order-actions.js';
import type { Wait } from './wait.js';

interface KitchenProps {
  cards: OrderCard[];
  waitOf: (card: OrderCard) => Wait;
  actions: OrderActions;
}

/** Every ticket complete and at the same time, for whoever has the hands busy. */
export function Kitchen({ cards, waitOf, actions }: KitchenProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15.5rem),1fr))] items-start gap-3">
      {cards.map((card) => (
        <Ticket key={card.order.id} card={card} wait={waitOf(card)} actions={actions} />
      ))}
    </div>
  );
}

function Ticket({ card, wait, actions }: { card: OrderCard; wait: Wait; actions: OrderActions }) {
  const { order } = card;
  const call = callOf(card);
  return (
    <Card
      role="article"
      aria-label={`Pedido ${order.code}`}
      className={cn('overflow-hidden pt-0 wrap-anywhere', call !== null && 'ring-4 ring-call')}
    >
      <header className={cn('px-4 py-2.5', waitClassOf(card, wait))}>
        <div className="flex items-baseline justify-between gap-2 font-extrabold">
          <h2 className="text-2xl leading-tight">{order.code}</h2>
          <p className="flex-none text-xl">
            {wait.amount} {wait.unit}
          </p>
        </div>
        <p className="flex flex-wrap justify-between gap-x-2 text-sm font-semibold">
          {ORDER_STATUS_LABELS[order.status]} <span>{formatTime(order.createdAt)}</span>
        </p>
        {call !== null && <p className="font-extrabold">{call}</p>}
      </header>
      <CardContent className="grid gap-2.5">
        {order.hold && <p className="font-bold">{HOLD_LABELS[order.hold]}</p>}
        <Items order={order} />
        <p className="border-t pt-2 text-sm">{order.address}</p>
        <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <strong>{formatPesos(order.total)}</strong>
          {order.payment.status !== 'paid' && (
            <span className="text-sm">{promisedPaymentOf(order)}</span>
          )}
          <PaymentBadge order={order} />
        </p>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <SeenButton card={card} actions={actions} className="flex-auto" />
        <Button
          asChild
          variant="link"
          className={cn('flex-auto px-2', call === null && 'order-last')}
        >
          <a href={orderHref(order.id)}>Ver pedido</a>
        </Button>
        <Advances card={card} actions={actions} />
      </CardFooter>
    </Card>
  );
}
