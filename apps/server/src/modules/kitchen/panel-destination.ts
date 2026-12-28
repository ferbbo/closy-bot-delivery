import { Injectable } from '@nestjs/common';

import { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { KitchenTicket } from './kitchen.js';
import { TicketDestination } from './ticket-destination.js';

/** The panel reads the order by itself: it only needs to know that there is something to read. */
@Injectable()
export class PanelDestination extends TicketDestination {
  readonly kind = 'panel';

  constructor(private readonly alerts: PanelAlerts) {
    super();
  }

  published(context: RestaurantContext, { orderId }: KitchenTicket): Promise<void> {
    return this.alerts.publish(context, { kind: 'kitchen_ticket_published', orderId });
  }

  updated(context: RestaurantContext, { orderId }: KitchenTicket): Promise<void> {
    return this.alerts.publish(context, { kind: 'kitchen_ticket_updated', orderId });
  }

  seen(context: RestaurantContext, orderId: string): Promise<void> {
    return this.alerts.publish(context, { kind: 'kitchen_ticket_seen', orderId });
  }
}
