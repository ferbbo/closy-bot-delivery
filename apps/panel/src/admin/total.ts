import type { BusinessMetrics } from './api.js';

/** All the businesses together. */
export function totalOf(
  businesses: readonly BusinessMetrics[],
): Omit<BusinessMetrics, 'restaurantId' | 'name'> {
  const sum = (read: (business: BusinessMetrics) => number) =>
    businesses.reduce((total, business) => total + read(business), 0);
  return {
    orders: {
      managed: sum(({ orders }) => orders.managed),
      managedWithHelp: sum(({ orders }) => orders.managedWithHelp),
      delivered: sum(({ orders }) => orders.delivered),
      inProgress: sum(({ orders }) => orders.inProgress),
      awaitingApproval: sum(({ orders }) => orders.awaitingApproval),
      cancelled: sum(({ orders }) => orders.cancelled),
      rejected: sum(({ orders }) => orders.rejected),
    },
    sales: sum(({ sales }) => sales),
    conversations: sum(({ conversations }) => conversations),
    conversationsWithStaff: sum(({ conversationsWithStaff }) => conversationsWithStaff),
    usage: {
      messagesSent: sum(({ usage }) => usage.messagesSent),
      inputTokens: sum(({ usage }) => usage.inputTokens),
      outputTokens: sum(({ usage }) => usage.outputTokens),
      audioSeconds: sum(({ usage }) => usage.audioSeconds),
    },
  };
}
