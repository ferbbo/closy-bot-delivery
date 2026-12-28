import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import {
  Kitchen,
  type KitchenTicket,
  type SeenOutcome,
  type SeenTicket,
  type TicketState,
} from './kitchen.js';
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

  /**
   * Who saw the ticket stays: a change later than that is one nobody has seen (D-61). It is always
   * later, also when the transaction of this change read its clock before somebody saw the ticket.
   */
  async update(context: RestaurantContext, ticket: KitchenTicket): Promise<{ updated: boolean }> {
    const { tx, restaurantId } = context;
    const count = await tx.$executeRaw`
      UPDATE kitchen_tickets SET updated_at = GREATEST(
        ${this.clock.now().toISOString()}::timestamptz,
        updated_at + interval '1 millisecond',
        seen_at + interval '1 millisecond'
      )
      WHERE restaurant_id = ${restaurantId}::uuid AND order_id = ${ticket.orderId}::uuid
        AND destination = ${this.destination.kind}::kitchen_destination`;
    if (count === 0) {
      return { updated: false };
    }
    await this.destination.updated(context, ticket);
    return { updated: true };
  }

  async statesOf(
    { tx, restaurantId }: RestaurantContext,
    orderIds: string[],
  ): Promise<TicketState[]> {
    const tickets = await tx.kitchenTicket.findMany({
      where: { restaurantId, orderId: { in: orderIds }, destination: this.destination.kind },
      select: {
        orderId: true,
        createdAt: true,
        updatedAt: true,
        seenAt: true,
        seenByStaffUserId: true,
      },
    });
    return tickets.map(({ orderId, createdAt, updatedAt, seenAt, seenByStaffUserId }) => ({
      orderId,
      publishedAt: createdAt,
      updatedAt,
      seen:
        seenAt && seenByStaffUserId !== null
          ? { staffUserId: seenByStaffUserId, at: seenAt }
          : null,
      isPending: !isSeen({ updatedAt, seenAt }),
    }));
  }

  async markSeen(
    context: RestaurantContext,
    { orderId, version, staffUserId }: SeenTicket,
  ): Promise<SeenOutcome> {
    const { tx, restaurantId } = context;
    const count = await tx.$executeRaw`
      UPDATE kitchen_tickets SET seen_by_staff_user_id = ${staffUserId}::uuid,
        seen_at = GREATEST(${this.clock.now().toISOString()}::timestamptz, updated_at)
      WHERE restaurant_id = ${restaurantId}::uuid AND order_id = ${orderId}::uuid
        AND destination = ${this.destination.kind}::kitchen_destination
        AND updated_at = ${version.toISOString()}::timestamptz
        AND (seen_at IS NULL OR seen_at < updated_at)`;
    if (count === 1) {
      await this.destination.seen(context, orderId);
      return { outcome: 'seen' };
    }
    const [state] = await this.statesOf(context, [orderId]);
    if (!state) {
      return { outcome: 'not_found' };
    }
    const isSameVersion = state.updatedAt.getTime() === version.getTime();
    return { outcome: isSameVersion ? 'already_seen' : 'outdated' };
  }
}

function isSeen({ updatedAt, seenAt }: { updatedAt: Date; seenAt: Date | null }): boolean {
  return seenAt !== null && seenAt >= updatedAt;
}
