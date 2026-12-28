import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import type { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import type { Clock } from '../../platform/clock/clock.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import {
  Kitchen,
  type KitchenTicket,
  type SeenOutcome,
  type SeenTicket,
  type TicketState,
} from './kitchen.js';

/** In memory: it keeps the tickets even if the transaction that published them is undone. */
export class FakeKitchen extends Kitchen {
  /** Each ticket as it was published or last updated. */
  readonly tickets: { restaurantId: string; ticket: KitchenTicket }[] = [];
  private readonly states = new Map<string, Omit<TicketState, 'isPending'>>();

  constructor(
    private readonly alerts: PanelAlerts = new FakePanelAlerts(),
    private readonly clock: Clock = new FakeClock('2026-12-28T00:30:00Z'),
  ) {
    super();
  }

  async publish(context: RestaurantContext, ticket: KitchenTicket): Promise<{ created: boolean }> {
    if (this.find(context, ticket.orderId)) {
      return { created: false };
    }
    this.tickets.push({
      restaurantId: context.restaurantId,
      ticket: structuredClone(ticket),
    });
    const now = this.clock.now();
    this.states.set(ticket.orderId, {
      orderId: ticket.orderId,
      publishedAt: now,
      updatedAt: now,
      seen: null,
    });
    await this.alerts.publish(context, {
      kind: 'kitchen_ticket_published',
      orderId: ticket.orderId,
    });
    return { created: true };
  }

  async update(context: RestaurantContext, ticket: KitchenTicket): Promise<{ updated: boolean }> {
    const published = this.find(context, ticket.orderId);
    if (!published) {
      return { updated: false };
    }
    published.ticket = structuredClone(ticket);
    const state = this.states.get(ticket.orderId);
    if (state) {
      const known = Math.max(state.updatedAt.getTime(), state.seen?.at.getTime() ?? 0);
      state.updatedAt = new Date(Math.max(this.clock.now().getTime(), known + 1));
    }
    await this.alerts.publish(context, { kind: 'kitchen_ticket_updated', orderId: ticket.orderId });
    return { updated: true };
  }

  statesOf(context: RestaurantContext, orderIds: string[]): Promise<TicketState[]> {
    return Promise.resolve(orderIds.flatMap((orderId) => this.stateOf(context, orderId) ?? []));
  }

  async markSeen(
    context: RestaurantContext,
    { orderId, version, staffUserId }: SeenTicket,
  ): Promise<SeenOutcome> {
    const state = this.stateOf(context, orderId);
    if (!state) {
      return { outcome: 'not_found' };
    }
    if (state.updatedAt.getTime() !== version.getTime()) {
      return { outcome: 'outdated' };
    }
    if (!state.isPending) {
      return { outcome: 'already_seen' };
    }
    const { publishedAt, updatedAt } = state;
    const at = new Date(Math.max(this.clock.now().getTime(), updatedAt.getTime()));
    this.states.set(orderId, { orderId, publishedAt, updatedAt, seen: { staffUserId, at } });
    await this.alerts.publish(context, { kind: 'kitchen_ticket_seen', orderId });
    return { outcome: 'seen' };
  }

  private stateOf(context: RestaurantContext, orderId: string): TicketState | undefined {
    const state = this.find(context, orderId) && this.states.get(orderId);
    return state && { ...state, isPending: state.seen === null || state.seen.at < state.updatedAt };
  }

  private find({ restaurantId }: RestaurantContext, orderId: string) {
    return this.tickets.find(
      (published) =>
        published.restaurantId === restaurantId && published.ticket.orderId === orderId,
    );
  }
}
