import { useState } from 'react';
import { createPortal } from 'react-dom';

import { orderHref, PATHS } from '../../links.js';
import type { ScreenProps } from '../../screens.js';
import { useRoute } from '../../shell/use-route.js';
import type { OrderCard } from './api.js';
import { Board } from './Board.js';
import { OrderDetail } from './OrderDetail.js';
import { Problem } from './OrderParts.js';
import './orders.css';
import { isCancelledByCustomer, useCalls } from './use-calls.js';
import { useLiveRead } from './use-live-read.js';
import { useOrderActions } from './use-order-actions.js';

const OTHER_SCREENS: string[] = Object.values(PATHS).filter((path) => path !== PATHS.orders);

/** It stays open behind the other screens, because it is the one that sounds (D-151). */
export function OrdersScreen({ id }: ScreenProps) {
  const { data: cards, problem, reload } = useLiveRead<OrderCard[]>('orders');
  const actions = useOrderActions(reload);
  const isBoardSeen = !OTHER_SCREENS.includes(useRoute().path) && id === null;
  const { isBlocked, unseen } = useCalls(cards, isBoardSeen);
  // Here and not next to the notices, which go away while an order is open.
  const [known, setKnown] = useState<string[]>([]);

  return (
    <>
      <FloatingCall unseen={isBoardSeen ? 0 : unseen} isBlocked={isBlocked} />
      {id !== null ? (
        <OrderDetail key={id} orderId={id} onChange={reload} />
      ) : (
        <div className="orders">
          <h1>Pedidos</h1>
          <Problem actions={actions} />
          {problem !== null && (
            <p className="problem" role="alert">
              No se pudieron leer los pedidos. Sigue intentando solo.
            </p>
          )}
          {cards && (
            <>
              <Cancellations
                cards={cards}
                known={known}
                onKnown={(orderId) => {
                  setKnown([...known, orderId]);
                }}
              />
              <Board cards={cards} actions={actions} />
            </>
          )}
        </div>
      )}
    </>
  );
}

/** Each tablet says that it knows: whoever is cooking may not be whoever is at the counter. */
function Cancellations({
  cards,
  known,
  onKnown,
}: {
  cards: OrderCard[];
  known: string[];
  onKnown: (orderId: string) => void;
}) {
  return cards
    .filter((card) => isCancelledByCustomer(card) && !known.includes(card.order.id))
    .map(({ order: { id, code } }) => (
      <div key={id} className="order-problem" role="alert">
        <p>
          El cliente canceló el pedido {code}. <a href={orderHref(id)}>Ver pedido</a>
        </p>
        <button
          type="button"
          onClick={() => {
            onKnown(id);
          }}
        >
          Entendido
        </button>
      </div>
    ));
}

/** Over any screen: a sound that nobody can explain, or that nobody can hear, is of no use. */
function FloatingCall({ unseen, isBlocked }: { unseen: number; isBlocked: boolean }) {
  if (unseen === 0 && !isBlocked) {
    return null;
  }
  return createPortal(
    <div className="floating-call" role="status">
      {unseen > 0 && (
        <a className="button" href={`#/${PATHS.orders}`}>
          {unseen === 1 ? 'Hay 1 pedido por ver' : `Hay ${unseen.toString()} pedidos por ver`}
        </a>
      )}
      {/* Any touch starts it, also the one of this button. */}
      {isBlocked && <button type="button">Activar el sonido de los pedidos</button>}
    </div>,
    document.body,
  );
}
