import { formatPesos, type OrderStatus } from '../../api.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { orderHref } from '../../links.js';
import type { OrderCard } from './api.js';
import { formatTime, paymentOf } from './format.js';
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
      <div className="board">
        {COLUMNS.map((status) => (
          <Column key={status} status={status} cards={inStatus(status)} actions={actions} />
        ))}
      </div>
      {ended.length > 0 && (
        <details className="ended">
          <summary>Terminados hace poco ({ended.length})</summary>
          <ul>
            {ended.map(({ order }) => (
              <li key={order.id}>
                <a href={orderHref(order.id)}>
                  <strong>{order.code}</strong> {order.customer.name}
                  <span>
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
    <section className={isWide ? 'column wide' : 'column'} aria-label={label}>
      <h2>
        {label} <span>{cards.length}</span>
      </h2>
      {cards.length === 0 && <p className="column-empty">Ninguno</p>}
      <div className="column-orders">
        {cards.map((card) => (
          <Card key={card.order.id} card={card} actions={actions} />
        ))}
      </div>
    </section>
  );
}

function Card({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  const { order, ticket } = card;
  return (
    <article
      className={ticket?.isCalling ? 'order calling' : 'order'}
      aria-label={`Pedido ${order.code}`}
    >
      <header>
        <h3>{order.code}</h3>
        <p>
          {formatTime(order.createdAt)}
          {order.customer.name !== null && ` · ${order.customer.name}`}
        </p>
      </header>
      <TicketCall card={card} actions={actions} />
      {order.hold && <p className="order-hold">{HOLD_LABELS[order.hold]}</p>}
      <Items order={order} />
      <p className="order-address">{order.address}</p>
      <p className="order-total">
        <strong>{formatPesos(order.total)}</strong>
        <span className={order.payment.status === 'receipt_received' ? 'to-check' : undefined}>
          {paymentOf(order)}
        </span>
      </p>
      <footer>
        <Advances card={card} actions={actions} />
        <a className="button" href={orderHref(order.id)}>
          Ver pedido
        </a>
      </footer>
    </article>
  );
}
