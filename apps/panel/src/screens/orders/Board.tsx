import { cn } from 'cn';

import { formatPesos, type OrderStatus } from '../../api.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardFooter, CardHeader } from '../../components/ui/card.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { orderHref } from '../../links.js';
import type { OrderCard } from './api.js';
import { formatTime, paymentStateOf, promisedPaymentOf } from './format.js';
import { Advances, HOLD_LABELS, Items, TicketCall } from './OrderParts.js';
import type { OrderActions } from './use-order-actions.js';

const COLUMNS = ['confirmed', 'preparing', 'on_the_way'] as const satisfies OrderStatus[];

/** Every order that goes on, by its status. The ones to approve only take room when there are any. */
export function Board({ cards, actions }: { cards: OrderCard[]; actions: OrderActions }) {
  const inStatus = (status: OrderStatus) => cards.filter(({ order }) => order.status === status);
  const waiting = inStatus('pending_approval');
  const ended = cards.filter(({ order }) => order.staffMoves.length === 0).reverse();

  return (
    <>
      {waiting.length > 0 && (
        <Column status="pending_approval" cards={waiting} actions={actions} isWide />
      )}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        {COLUMNS.map((status) => (
          <Column key={status} status={status} cards={inStatus(status)} actions={actions} />
        ))}
      </div>
      {ended.length > 0 && (
        <details>
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-primary">
            Terminados hace poco ({ended.length})
          </summary>
          <ul className="grid gap-px wrap-anywhere">
            {ended.map(({ order }) => (
              <li key={order.id}>
                <a
                  className="flex min-h-12 flex-wrap items-center gap-x-3 bg-card px-4 py-1"
                  href={orderHref(order.id)}
                >
                  <strong>{order.code}</strong> {order.customer.name}
                  <span className="ml-auto">
                    {ORDER_STATUS_LABELS[order.status]} · {formatTime(order.lastChange.at)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

interface ColumnProps {
  status: OrderStatus;
  cards: OrderCard[];
  actions: OrderActions;
  isWide?: boolean;
}

function Column({ status, cards, actions, isWide = false }: ColumnProps) {
  const label = ORDER_STATUS_LABELS[status];
  return (
    <section className="grid min-w-0 gap-3" aria-label={label}>
      <h2 className="flex justify-between border-b-3 border-foreground pb-1 text-xl font-bold">
        {label} <span>{cards.length}</span>
      </h2>
      {cards.length === 0 && <p className="text-muted-foreground">Ninguno</p>}
      <div
        className={cn(
          'grid items-start gap-3',
          isWide && 'grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))]',
        )}
      >
        {cards.map((card) => (
          <OrderTicket key={card.order.id} card={card} actions={actions} />
        ))}
      </div>
    </section>
  );
}

function OrderTicket({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  const { order, ticket } = card;
  return (
    <Card
      role="article"
      aria-label={`Pedido ${order.code}`}
      className={cn('wrap-anywhere', ticket?.isCalling && 'border-t-call')}
    >
      <CardHeader className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0">
        <h3 className="text-3xl leading-tight font-bold">{order.code}</h3>
        <p className="text-muted-foreground">
          {formatTime(order.createdAt)}
          {order.customer.name !== null && ` · ${order.customer.name}`}
        </p>
      </CardHeader>
      <TicketCall card={card} actions={actions} />
      <CardContent className="grid gap-2.5">
        {order.hold && <p className="font-bold">{HOLD_LABELS[order.hold]}</p>}
        <Items order={order} />
        <p className="border-t border-dashed border-muted-foreground pt-2">{order.address}</p>
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <strong className="text-xl">{formatPesos(order.total)}</strong>
          {order.payment.status !== 'paid' && <span>{promisedPaymentOf(order)}</span>}
        </p>
        {order.payment.status !== 'pending' && (
          <Badge variant={order.payment.status === 'paid' ? 'secondary' : 'call'}>
            {paymentStateOf(order.payment)}
          </Badge>
        )}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Advances card={card} actions={actions} />
        <Button asChild variant="outline" className="flex-auto">
          <a href={orderHref(order.id)}>Ver pedido</a>
        </Button>
      </CardFooter>
    </Card>
  );
}
