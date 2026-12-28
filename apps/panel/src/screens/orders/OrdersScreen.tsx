import { cn } from 'cn';
import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { Notice } from '../../components/Notice.js';
import { Button } from '../../components/ui/button.js';
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { orderHref, PATHS } from '../../links.js';
import type { ScreenProps } from '../../screens.js';
import { useRoute } from '../../shell/use-route.js';
import type { OrderCard } from './api.js';
import { type Filter, GOING_ON, goingOn, hasEnded, isShown } from './queue.js';
import { formatTime } from './format.js';
import { Kitchen } from './Kitchen.js';
import { OrderDetail } from './OrderDetail.js';
import { OrderList } from './OrderList.js';
import { Problem } from './OrderParts.js';
import { isCancelledByCustomer, useCalls } from './use-calls.js';
import { useLiveRead } from './use-live-read.js';
import { useOrderActions } from './use-order-actions.js';
import { useWaits } from './wait.js';

const OTHER_SCREENS: string[] = Object.values(PATHS).filter((path) => path !== PATHS.orders);

/** With this room, the list and an order fit side by side: the `lg` of the classes, here. */
const WIDE = window.matchMedia('(min-width: 64rem)');

/** It stays open behind the other screens, because it is the one that sounds (D-151). */
export function OrdersScreen({ id }: ScreenProps) {
  const { data: cards, readAt, problem, reload } = useLiveRead<OrderCard[]>('orders');
  const actions = useOrderActions(reload);
  const waitOf = useWaits(readAt);
  const isWide = useSyncExternalStore(subscribeToWidth, () => WIDE.matches);
  const isSeen = !OTHER_SCREENS.includes(useRoute().path);
  const isListSeen = isSeen && (id === null || isWide);
  const { isBlocked, unseen } = useCalls(cards, isListSeen);
  const [view, setView] = useView();
  const [filter, setFilter] = useState<Filter>('all');
  // Here and not next to the notices, which go away while an order is open.
  const [known, setKnown] = useState<string[]>([]);

  const active = goingOn(cards ?? []);
  const shown = active.filter((card) => isShown(card, filter));
  // A link to an order opens it, also from the kitchen.
  const isKitchen = view === 'kitchen' && id === null;
  const openId = useOpenId(id, cards, active[0]?.order.id ?? null);

  return (
    <>
      <FloatingCall unseen={isListSeen ? 0 : unseen} isBlocked={isBlocked} />
      <div
        className={cn(
          'flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-4 py-2.5',
          id !== null && 'max-lg:hidden',
        )}
      >
        <h1 className="max-xl:mr-auto">Pedidos</h1>
        <Filters active={active} filter={filter} onFilter={setFilter} />
        <Views
          isKitchen={isKitchen}
          onView={(next) => {
            setView(next);
            // The link of an order always opens the list: without leaving it, the kitchen never would.
            window.location.hash = `#/${PATHS.orders}`;
          }}
        />
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            'grid min-w-0 flex-1 content-start gap-3 p-3 pb-20 rail:overflow-y-auto',
            !isKitchen && 'lg:max-w-88',
            id !== null && 'max-lg:hidden',
          )}
        >
          <Problem actions={actions} />
          {problem !== null && (
            <p className="font-semibold text-destructive" role="alert">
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
              {shown.length === 0 && (
                <p className="px-1 py-3">
                  {active.length === 0
                    ? 'No hay pedidos en curso. El próximo aparece aquí y suena.'
                    : 'Ningún pedido en este estado.'}
                </p>
              )}
              {isKitchen ? (
                <Kitchen cards={shown} waitOf={waitOf} actions={actions} />
              ) : (
                <OrderList
                  cards={shown}
                  waitOf={waitOf}
                  openId={isWide ? openId : null}
                  actions={actions}
                />
              )}
              <Ended cards={cards.filter(hasEnded).reverse()} />
            </>
          )}
        </div>
        {/* Only while it is seen: its dialogs would stay on top of another screen. */}
        {isSeen && !isKitchen && (id !== null || isWide) && (
          <div className="flex min-w-0 flex-1 flex-col bg-card lg:border-l">
            {openId !== null && <OrderDetail key={openId} orderId={openId} onChange={reload} />}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The order next to the list: the one of the link, or the last one that was open. At first, the
 * one that waits the most. It never changes by itself, or a tap could land on another order.
 */
function useOpenId(
  id: string | null,
  cards: OrderCard[] | null,
  first: string | null,
): string | null {
  const [open, setOpen] = useState<string | null>(null);
  // One of long ago, or that does not exist, was only there because of its link.
  const isListed = cards === null || cards.some(({ order }) => order.id === open);
  const next = id ?? (isListed ? open : null) ?? first;
  if (next !== open) {
    setOpen(next);
  }
  return next;
}

type View = 'list' | 'kitchen';

const VIEW_KEY = 'closy.orders.view';

/** Each tablet remembers its own: the one of the kitchen is not the one of the counter. */
function useView(): [View, (view: View) => void] {
  const [view, setView] = useState<View>(() => {
    try {
      return window.localStorage.getItem(VIEW_KEY) === 'kitchen' ? 'kitchen' : 'list';
    } catch {
      return 'list';
    }
  });
  return [
    view,
    (next) => {
      setView(next);
      try {
        window.localStorage.setItem(VIEW_KEY, next);
      } catch {
        // Without storage it only lasts until the page is closed.
      }
    },
  ];
}

const FILTERS: { filter: Filter; label: string }[] = [
  { filter: 'all', label: 'Todos' },
  ...GOING_ON.map((status) => ({ filter: status, label: ORDER_STATUS_LABELS[status] })),
];

function Filters({
  active,
  filter: current,
  onFilter,
}: {
  active: OrderCard[];
  filter: Filter;
  onFilter: (filter: Filter) => void;
}) {
  return (
    <div
      className="flex gap-1 [scrollbar-width:none] max-xl:order-last max-xl:basis-full max-xl:overflow-x-auto xl:mr-auto"
      role="group"
      aria-label="Filtrar por estado"
    >
      {FILTERS.map(({ filter, label }) => {
        // Not with `isShown`: what calls is on every list, but it only counts in its own.
        const count = active.filter(
          ({ order }) => filter === 'all' || order.status === filter,
        ).length;
        const isOn = filter === current;
        return (
          <button
            key={filter}
            type="button"
            aria-pressed={isOn}
            className={cn(
              'inline-flex min-h-12 flex-none items-center gap-2 rounded-full px-3 font-bold hover:bg-muted',
              isOn && 'bg-foreground text-white hover:bg-foreground',
            )}
            onClick={() => {
              onFilter(filter);
            }}
          >
            {label}
            <span
              className={cn(
                'min-w-6 rounded-full bg-muted px-1.5 text-center text-sm leading-6 font-extrabold text-foreground',
                filter === 'pending_approval' && count > 0 && 'bg-call',
              )}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Views({ isKitchen, onView }: { isKitchen: boolean; onView: (view: View) => void }) {
  const views = [
    { view: 'list', label: 'Lista', isOn: !isKitchen },
    { view: 'kitchen', label: 'Cocina', isOn: isKitchen },
  ] as const;
  return (
    <div className="flex rounded-xl bg-muted p-1" role="group" aria-label="Forma de ver">
      {views.map(({ view, label, isOn }) => (
        <button
          key={view}
          type="button"
          aria-pressed={isOn}
          className={cn('min-h-12 rounded-lg px-4 font-bold', isOn && 'bg-card')}
          onClick={() => {
            onView(view);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Ended({ cards }: { cards: OrderCard[] }) {
  return (
    cards.length > 0 && (
      <details>
        <summary className="flex min-h-12 cursor-pointer items-center px-1 font-bold text-primary">
          Terminados hace poco ({cards.length})
        </summary>
        <ul className="grid gap-1.5 wrap-anywhere">
          {cards.map(({ order }) => (
            <li key={order.id}>
              <a
                className="flex min-h-12 flex-wrap items-center gap-x-3 rounded-lg bg-card px-4 py-1"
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
    )
  );
}

function subscribeToWidth(onChange: () => void): () => void {
  WIDE.addEventListener('change', onChange);
  return () => {
    WIDE.removeEventListener('change', onChange);
  };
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
      <Notice
        key={id}
        onKnown={() => {
          onKnown(id);
        }}
      >
        El cliente canceló el pedido {code}.{' '}
        <a className="text-primary underline" href={orderHref(id)}>
          Ver pedido
        </a>
      </Notice>
    ));
}

/** Over any screen: a sound that nobody can explain, or that nobody can hear, is of no use. */
function FloatingCall({ unseen, isBlocked }: { unseen: number; isBlocked: boolean }) {
  if (unseen === 0 && !isBlocked) {
    return null;
  }
  return createPortal(
    <div
      className="fixed top-2 left-1/2 z-10 flex w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 flex-wrap justify-center gap-2"
      role="status"
    >
      {unseen > 0 && (
        <Button asChild variant="call">
          <a href={`#/${PATHS.orders}`}>
            {unseen === 1 ? 'Hay 1 pedido por ver' : `Hay ${unseen.toString()} pedidos por ver`}
          </a>
        </Button>
      )}
      {/* Any touch starts it, also the one of this button. */}
      {isBlocked && (
        <Button type="button" variant="call">
          Activar el sonido de los pedidos
        </Button>
      )}
    </div>,
    document.body,
  );
}
