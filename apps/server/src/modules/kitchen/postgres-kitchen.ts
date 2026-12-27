import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { Kitchen, type KitchenTicket } from './kitchen.js';
import { TicketDestination } from './ticket-destination.js';

@Injectable()
export class PostgresKitchen extends Kitchen {
  constructor(
    private readonly destination: TicketDestination,
    private readonly clock: Clock,
  ) {
    super();
  }

  async publish(context: RestaurantContext, ticket: KitchenTicket): Promise<{ created: boolean }> {
    const { tx, restaurantId } = context;
    const now = this.clock.now();
    // The unique key of order and destination decides, also between two publications at once.
    const { count } = await tx.kitchenTicket.createMany({
      data: {
        restaurantId,
        orderId: ticket.orderId,
        destination: this.destination.kind,
        createdAt: now,
        updatedAt: now,
      },
      skipDuplicates: true,
    });
    if (count === 0) {
      return { created: false };
    }
    await this.destination.published(context, ticket);
    return { created: true };
  }

  /** Who saw the ticket stays: a change later than that is one nobody has seen (D-61). */
  async update(context: RestaurantContext, ticket: KitchenTicket): Promise<{ updated: boolean }> {
    const { tx, restaurantId } = context;
    const { count } = await tx.kitchenTicket.updateMany({
      where: { restaurantId, orderId: ticket.orderId, destination: this.destination.kind },
      data: { updatedAt: this.clock.now() },
    });
    if (count === 0) {
      return { updated: false };
    }
    await this.destination.updated(context, ticket);
    return { updated: true };
  }
}
