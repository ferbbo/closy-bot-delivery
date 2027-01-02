/** What the administration sends to its page. The page imports these types and nothing else. */

export interface AdminView {
  name: string;
}

/** Orders that the agent took, by their status of today. */
export interface OrderCounts {
  /** The ones that count as managed by the agent (D-192). */
  managed: number;
  /** Of the managed ones, where somebody of the restaurant wrote before the order. */
  managedWithHelp: number;
  /** The managed ones are these two. */
  delivered: number;
  inProgress: number;
  awaitingApproval: number;
  cancelled: number;
  rejected: number;
}

/** In units: what each one costs is not in this system. */
export interface Usage {
  messagesSent: number;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
}

export interface BusinessMetrics {
  restaurantId: string;
  name: string;
  orders: OrderCounts;
  /** Of the managed orders, with their delivery, in pesos. */
  sales: number;
  conversations: number;
  conversationsWithStaff: number;
  usage: Usage;
}

/** Months are `YYYY-MM`, in the time of Bogotá. */
export interface BusinessesMonth {
  month: string;
  currentMonth: string;
  businesses: BusinessMetrics[];
}
