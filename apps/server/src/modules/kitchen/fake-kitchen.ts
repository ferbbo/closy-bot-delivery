import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import type { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { Kitchen, type KitchenTicket } from './kitchen.js';

/** In memory: it keeps the tickets even if the transaction that published them is undone. */
export class FakeKitchen extends Kitchen {
  /** Each ticket as it was published or last updated. */
  readonly tickets: { restaurantId: string; ticket: KitchenTicket }[] = [];

  constructor(private readonly alerts: PanelAlerts = new FakePanelAlerts()) {
    super();
  }

  async publish(context: RestaurantContext, ticket: KitchenTicket): Promise<{ created: boolean }> {
    if (this.find(context, ticket)) {
      return { created: false };
    }
    this.tickets.push({
      restaurantId: context.restaurantId,
      ticket: structuredClone(ticket),
    });
    await this.alerts.publish(context, {
      kind: 'kitchen_ticket_published',
      orderId: ticket.orderId,
    });
    return { created: true };
  }

  async update(context: RestaurantContext, ticket: KitchenTicket): Promise<{ updated: boolean }> {
    const published = this.find(context, ticket);
    if (!published) {
      return { updated: false };
    }
    published.ticket = structuredClone(ticket);
    await this.alerts.publish(context, { kind: 'kitchen_ticket_updated', orderId: ticket.orderId });
    return { updated: true };
  }

  private find({ restaurantId }: RestaurantContext, { orderId }: KitchenTicket) {
    return this.tickets.find(
      (published) =>
        published.restaurantId === restaurantId && published.ticket.orderId === orderId,
    );
  }
}
