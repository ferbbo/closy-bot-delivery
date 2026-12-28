import type { OrderStatus, PaymentStatus } from '../../platform/database/generated/enums.js';
import type { Order, OrderActor } from './orders.js';

type Mover = Exclude<OrderActor['kind'], 'system'>;

/** The approved table (docs/modelo-de-datos.md, D-12): to which statuses it goes, and who does it. */
const TRANSITIONS: Record<OrderStatus, Partial<Record<OrderStatus, readonly Mover[]>>> = {
  pending_approval: {
    confirmed: ['staff'],
    rejected: ['staff'],
    cancelled: ['staff', 'customer'],
  },
  confirmed: {
    preparing: ['staff'],
    rejected: ['staff'],
    cancelled: ['staff', 'customer'],
  },
  preparing: { on_the_way: ['staff'], cancelled: ['staff'] },
  on_the_way: { delivered: ['staff'] },
  delivered: {},
  cancelled: {},
  rejected: {},
};

/** The final ones: nothing leaves them. */
export const ENDED_STATUSES = (Object.keys(TRANSITIONS) as OrderStatus[]).filter(
  (status) => Object.keys(TRANSITIONS[status]).length === 0,
);

/** What decides what may be done with an order. */
export interface OrderFacts {
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  total: number;
  /** `restaurants.manual_approval_threshold`. */
  approvalThreshold: number;
  /** Decided when it was created (D-79). */
  prepaymentDemanded: boolean;
}

export function initialStatusOf({
  total,
  approvalThreshold,
  prepaymentDemanded,
}: Omit<OrderFacts, 'status' | 'paymentStatus'>): Extract<
  OrderStatus,
  'confirmed' | 'pending_approval'
> {
  return total > approvalThreshold || prepaymentDemanded ? 'pending_approval' : 'confirmed';
}

/** What `Order` says that can be done with it now. */
export function rulesOf({
  status,
  paymentStatus,
  total,
  approvalThreshold,
  prepaymentDemanded,
}: OrderFacts): Pick<
  Order,
  'hold' | 'staffMoves' | 'cancellationBlock' | 'modificationBlock' | 'modificationLimit'
> {
  const isWaiting = status === 'pending_approval';
  const isBeforeKitchen = isWaiting || status === 'confirmed';
  const isLarge = total > approvalThreshold;
  return {
    // One that is no longer large still waits for a person, unless it only lacked its payment.
    hold: !isWaiting ? null : prepaymentDemanded && !isLarge ? 'prepayment' : 'large_order',
    staffMoves: movesOf(status, 'staff'),
    cancellationBlock: !movesOf(status, 'customer').includes('cancelled')
      ? 'too_late'
      : paymentStatus === 'paid'
        ? 'paid'
        : null,
    modificationBlock: !isBeforeKitchen
      ? 'too_late'
      : paymentStatus !== 'pending'
        ? 'payment_started'
        : null,
    modificationLimit: isWaiting ? null : approvalThreshold,
  };
}

/** If the table lets that person or that customer do it. */
export function mayMove(from: OrderStatus, to: OrderStatus, by: OrderActor['kind']): boolean {
  return by !== 'system' && movesOf(from, by).includes(to);
}

/** The restaurant or the customer ended it before it was delivered. */
export function isStopped(
  status: OrderStatus,
): status is Extract<OrderStatus, 'cancelled' | 'rejected'> {
  return status === 'cancelled' || status === 'rejected';
}

function movesOf(status: OrderStatus, mover: Mover): OrderStatus[] {
  const targets = Object.entries(TRANSITIONS[status]) as [OrderStatus, readonly Mover[]][];
  return targets.flatMap(([to, movers]) => (movers.includes(mover) ? [to] : []));
}
