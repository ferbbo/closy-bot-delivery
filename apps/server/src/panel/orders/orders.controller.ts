import { Body, ConflictException, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { z } from 'zod';

import { Kitchen } from '../../modules/kitchen/kitchen.js';
import {
  type Order,
  Orders,
  transitionReasonSchema,
  type TransitionRequest,
} from '../../modules/orders/orders.js';
import { Payments } from '../../modules/orders/payments.js';
import { Clock } from '../../platform/clock/clock.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import type { StaffSession } from '../access/panel-access.js';
import { CurrentStaff } from '../access/staff-guard.js';
import type { OrderConflict, OrderView } from '../api/orders.js';
import { PanelController } from '../http/panel-controller.js';
import { ValidPipe } from '../http/valid-pipe.js';
import { OrderViews } from '../order-views/order-views.js';
import { StaffNames } from '../staff-names/staff-names.js';
import type { OrderCard, ReceiptView, TicketView } from './api.js';

/** How long an order stays in the list after it ended, to see what just happened (D-155). */
export const ENDED_ORDERS_MS = 3 * 60 * 60 * 1_000;

const idSchema = z.guid();
const versionSchema = z.iso.datetime().transform((text) => new Date(text));

const moveSchema = z.discriminatedUnion('to', [
  z.object({
    to: z.enum(['confirmed', 'preparing', 'on_the_way', 'delivered']),
    /** The ticket that was on the screen: whoever moves its order has seen it (D-156). */
    seenVersion: versionSchema.optional(),
  }),
  z.object({
    to: z.enum(['cancelled', 'rejected']),
    // One of only invisible characters says nothing, and `orders` would fail with it.
    reason: transitionReasonSchema.regex(/[^\s\p{C}]/u),
  }),
]);
type Move = z.infer<typeof moveSchema>;

const seenSchema = z.object({ version: versionSchema });
const assignmentSchema = z.object({ messageId: idSchema });

@PanelController('orders')
export class OrdersController {
  constructor(
    private readonly database: Database,
    private readonly orders: Orders,
    private readonly payments: Payments,
    private readonly kitchen: Kitchen,
    private readonly views: OrderViews,
    private readonly staffNames: StaffNames,
    private readonly clock: Clock,
  ) {}

  /** What is going on and what just ended, from the oldest. */
  @Get()
  list(@CurrentStaff() { restaurantId }: StaffSession): Promise<OrderCard[]> {
    const changedSince = new Date(this.clock.now().getTime() - ENDED_ORDERS_MS);
    return this.database.withRestaurant(restaurantId, async (context) =>
      this.cardsOf(context, await this.orders.listForPanel(context, { changedSince })),
    );
  }

  /** Any order of the restaurant, however old. */
  @Get(':orderId')
  one(
    @CurrentStaff() { restaurantId }: StaffSession,
    @Param('orderId', new ValidPipe(idSchema)) orderId: string,
  ): Promise<OrderCard> {
    return this.database.withRestaurant(restaurantId, async (context) =>
      this.cardOf(context, await this.find(context, orderId)),
    );
  }

  @Put(':orderId/status')
  move(
    @CurrentStaff() { restaurantId, staffUserId }: StaffSession,
    @Param('orderId', new ValidPipe(idSchema)) orderId: string,
    @Body(new ValidPipe(moveSchema)) move: Move,
  ): Promise<OrderCard> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const result = await this.orders.transition(context, requestOf(orderId, staffUserId, move));
      if (result.outcome === 'not_found') {
        throw new NotFoundException();
      }
      if (result.outcome !== 'changed') {
        throw await this.conflict(context, 'not_allowed', result.order);
      }
      if ('seenVersion' in move && move.seenVersion) {
        const version = move.seenVersion;
        // If it changed in between, it keeps calling: they have not seen that change.
        await this.kitchen.markSeen(context, { orderId, version, staffUserId });
      }
      return this.cardOf(context, result.order);
    });
  }

  /** Who was late, or saw a version that changed, gets the ticket as it is: maybe still calling. */
  @Put(':orderId/ticket/seen')
  markSeen(
    @CurrentStaff() { restaurantId, staffUserId }: StaffSession,
    @Param('orderId', new ValidPipe(idSchema)) orderId: string,
    @Body(new ValidPipe(seenSchema)) { version }: z.infer<typeof seenSchema>,
  ): Promise<OrderCard> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const { outcome } = await this.kitchen.markSeen(context, { orderId, version, staffUserId });
      if (outcome === 'not_found') {
        throw new NotFoundException();
      }
      return this.cardOf(context, await this.find(context, orderId));
    });
  }

  /** Asked for each time the image is shown, because its link expires (D-97). */
  @Get(':orderId/receipt')
  receipt(
    @CurrentStaff() { restaurantId }: StaffSession,
    @Param('orderId', new ValidPipe(idSchema)) orderId: string,
  ): Promise<ReceiptView> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const order = await this.find(context, orderId);
      const recent = await this.orders.listOfCustomer(context, order.customerId);
      const assignableTo = recent.filter(
        ({ id, status, payment }) =>
          id !== orderId &&
          payment.status !== 'paid' &&
          status !== 'cancelled' &&
          status !== 'rejected',
      );
      return {
        url: await this.payments.receiptUrl(context, orderId),
        assignableTo: await this.views.of(context, assignableTo),
      };
    });
  }

  /** Gives this order an image of its customer, taking it from the unpaid one that had it. */
  @Put(':orderId/receipt')
  assignReceipt(
    @CurrentStaff() { restaurantId, staffUserId }: StaffSession,
    @Param('orderId', new ValidPipe(idSchema)) orderId: string,
    @Body(new ValidPipe(assignmentSchema)) { messageId }: z.infer<typeof assignmentSchema>,
  ): Promise<OrderCard> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const assignment = { orderId, messageId, staffUserId };
      const result = await this.payments.assignReceipt(context, assignment);
      switch (result.outcome) {
        case 'attached':
          return this.cardOf(context, result.order);
        case 'already_paid':
          throw await this.conflict(context, 'already_paid', result.order);
        case 'not_found':
          throw new NotFoundException();
      }
    });
  }

  private async find(context: RestaurantContext, orderId: string): Promise<Order> {
    const order = await this.orders.get(context, orderId);
    if (!order) {
      throw new NotFoundException();
    }
    return order;
  }

  private async conflict(
    context: RestaurantContext,
    code: OrderConflict['code'],
    order: Order,
  ): Promise<ConflictException> {
    const body: OrderConflict = { code, order: await this.views.ofOne(context, order) };
    return new ConflictException(body);
  }

  private async cardOf(context: RestaurantContext, order: Order): Promise<OrderCard> {
    const view = await this.views.ofOne(context, order);
    const ticketOf = await this.ticketsOf(context, [order]);
    return { order: view, waitedMs: this.waitedMsOf(view), ticket: ticketOf(order.id) };
  }

  private async cardsOf(context: RestaurantContext, orders: Order[]): Promise<OrderCard[]> {
    const views = await this.views.of(context, orders);
    const ticketOf = await this.ticketsOf(context, orders);
    return views.map((order) => ({
      order,
      waitedMs: this.waitedMsOf(order),
      ticket: ticketOf(order.id),
    }));
  }

  private waitedMsOf({ createdAt }: OrderView): number {
    return this.clock.now().getTime() - new Date(createdAt).getTime();
  }

  private async ticketsOf(
    context: RestaurantContext,
    orders: Order[],
  ): Promise<(orderId: string) => TicketView | null> {
    // An order that nobody can move has ended.
    const active = new Set(orders.flatMap(({ id, staffMoves }) => (staffMoves.length ? [id] : [])));
    const states = await this.kitchen.statesOf(
      context,
      orders.map(({ id }) => id),
    );
    const nameOf = await this.staffNames.of(
      context,
      states.flatMap(({ seen }) => (seen ? [seen.staffUserId] : [])),
    );
    const tickets = new Map(
      states.map(({ orderId, updatedAt, isPending, seen }): [string, TicketView] => [
        orderId,
        {
          version: updatedAt.toISOString(),
          isCalling: isPending && active.has(orderId),
          lastSeen: seen && { byName: nameOf(seen.staffUserId), at: seen.at.toISOString() },
        },
      ]),
    );
    return (orderId) => tickets.get(orderId) ?? null;
  }
}

function requestOf(orderId: string, staffUserId: string, move: Move): TransitionRequest {
  const by = { kind: 'staff', staffUserId } as const;
  return 'reason' in move
    ? { orderId, by, to: move.to, reason: move.reason }
    : { orderId, by, to: move.to };
}
