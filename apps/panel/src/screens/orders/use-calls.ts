import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { OrderCard } from './api.js';
import { chime } from './chime.js';

const REPEAT_MS = 4_000;

/** The customer cancelled it: the kitchen has to stop, and nobody here did it. */
export const isCancelledByCustomer = ({ order }: OrderCard): boolean =>
  order.status === 'cancelled' && order.lastChange.by === 'customer';

/**
 * Makes the orders sound, by how they are and not by their alert, which may be lost (D-157). A
 * ticket calls until somebody sees it; one to approve, or cancelled by the customer, only once.
 */
export function useCalls(
  cards: OrderCard[] | null,
  isBoardSeen: boolean,
): { isBlocked: boolean; unseen: number } {
  const isBlocked = useSyncExternalStore(chime.subscribe, chime.isBlocked);
  const heard = useRef(new Set<string>());
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());

  const isCalling = cards?.some(({ ticket }) => ticket?.isCalling) ?? false;
  useEffect(() => {
    if (!isCalling || isBlocked) {
      return;
    }
    chime.ring();
    const repeat = window.setInterval(chime.ring, REPEAT_MS);
    return () => {
      window.clearInterval(repeat);
    };
  }, [isCalling, isBlocked]);

  useEffect(() => {
    const news = (cards ?? []).flatMap(newsOf);
    if (news.some((key) => !heard.current.has(key))) {
      chime.ring();
    }
    heard.current = new Set(news);
    if (isBoardSeen) {
      setShown(new Set(news));
    }
  }, [cards, isBoardSeen]);

  const unseen = (cards ?? []).filter(
    (card) => card.ticket?.isCalling === true || newsOf(card).some((key) => !shown.has(key)),
  ).length;
  return { isBlocked, unseen };
}

/** What sounds once, and has to be seen on the board. */
function newsOf(card: OrderCard): string[] {
  const { id, status } = card.order;
  return status === 'pending_approval' || isCancelledByCustomer(card) ? [`${status}:${id}`] : [];
}
