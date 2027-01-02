import type { BusinessOrders, BusinessUsage } from '../../platform/database/database.js';
import type { BusinessMetrics, OrderCounts } from '../api.js';

type Group = Exclude<keyof OrderCounts, 'managed' | 'managedWithHelp'>;

const GROUPS: Record<BusinessOrders['status'], Group> = {
  pending_approval: 'awaitingApproval',
  confirmed: 'inProgress',
  preparing: 'inProgress',
  on_the_way: 'inProgress',
  delivered: 'delivered',
  cancelled: 'cancelled',
  rejected: 'rejected',
};

/**
 * Which orders count as managed by the agent (D-192): the ones that reached the kitchen and were
 * not cancelled. It is the only place that decides it.
 */
const MANAGED: ReadonlySet<Group> = new Set<Group>(['inProgress', 'delivered']);

/** One per restaurant, in the order of `usage`, which brings all of them. */
export function businessMetrics(
  usage: readonly BusinessUsage[],
  orders: readonly BusinessOrders[],
): BusinessMetrics[] {
  return usage.map(({ restaurantId, name, conversations, conversationsWithStaff, ...used }) => ({
    restaurantId,
    name,
    ...summarize(orders.filter((row) => row.restaurantId === restaurantId)),
    conversations,
    conversationsWithStaff,
    usage: used,
  }));
}

function summarize(rows: BusinessOrders[]): Pick<BusinessMetrics, 'orders' | 'sales'> {
  const orders: OrderCounts = {
    managed: 0,
    managedWithHelp: 0,
    delivered: 0,
    inProgress: 0,
    awaitingApproval: 0,
    cancelled: 0,
    rejected: 0,
  };
  let sales = 0;
  for (const row of rows) {
    const group = GROUPS[row.status];
    orders[group] += row.orders;
    if (MANAGED.has(group)) {
      orders.managed += row.orders;
      orders.managedWithHelp += row.helped ? row.orders : 0;
      sales += row.total;
    }
  }
  return { orders, sales };
}
