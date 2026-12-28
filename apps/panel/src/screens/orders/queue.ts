import type { OrderStatus } from '../../api.js';
import type { OrderCard } from './api.js';

export const GOING_ON = [
  'pending_approval',
  'confirmed',
  'preparing',
  'on_the_way',
] as const satisfies OrderStatus[];

export type Filter = 'all' | (typeof GOING_ON)[number];

/** An order that nobody can move has ended. */
export const hasEnded = ({ order }: OrderCard): boolean => order.staffMoves.length === 0;

/** First what waits for somebody to look at it; then, whoever has waited the longest. */
export function goingOn(cards: OrderCard[]): OrderCard[] {
  return cards
    .filter((card) => !hasEnded(card))
    .sort((one, other) => rankOf(one) - rankOf(other) || other.waitedMs - one.waitedMs);
}

/** What calls is always there: nobody would know what sounds. */
export const isShown = (card: OrderCard, filter: Filter): boolean =>
  filter === 'all' || card.order.status === filter || card.ticket?.isCalling === true;

function rankOf({ order, ticket }: OrderCard): number {
  if (ticket?.isCalling) {
    return 0;
  }
  return order.status === 'pending_approval' ? 1 : 2;
}
