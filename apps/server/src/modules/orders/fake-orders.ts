import { randomUUID } from 'node:crypto';

import { FakePanelAlerts } from '../../platform/alerts/fake-panel-alerts.js';
import type { PanelAlert, PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import type { Clock } from '../../platform/clock/clock.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import { RECENT_ORDERS_LIMIT } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PrepaymentPolicy,
} from '../../platform/database/generated/enums.js';
import { formatPesos } from '../../platform/text/pesos.js';
import { FakeKitchen } from '../kitchen/fake-kitchen.js';
import type { Kitchen, KitchenTicket } from '../kitchen/kitchen.js';
import { FakeOutbox } from '../outbox/fake-outbox.js';
import type { MessageOrigin, Outbox } from '../outbox/outbox.js';
import {
  assertTransitionReason,
  type CreateOutcome,
  type ModifyOutcome,
  type NewOrder,
  type Order,
  type OrderActor,
  type OrderHold,
  type OrderModification,
  type OrderPayment,
  Orders,
  totalsOf,
  type TransitionOutcome,
  type TransitionRequest,
} from './orders.js';

export interface FakeOrderSettings {
  approvalThreshold: number;
  prepayment: PrepaymentPolicy;
}

export type FakeOrderEvent =
  | { kind: 'transition'; from: OrderStatus | null; to: OrderStatus; by: OrderActor }
  | { kind: 'modification'; by: OrderActor }
  | { kind: 'payment'; from: PaymentStatus; to: PaymentStatus; by: OrderActor };

/** An order without what is calculated each time it is read. */
type Stored = Omit<
  Order,
  | 'subtotal'
  | 'total'
  | 'hold'
  | 'staffMoves'
  | 'cancellationBlock'
  | 'modificationBlock'
  | 'modificationLimit'
> & { restaurantId: string; prepaymentDemanded: boolean };

const STAFF_MOVES: Record<OrderStatus, OrderStatus[]> = {
  pending_approval: ['confirmed', 'rejected', 'cancelled'],
  confirmed: ['preparing', 'rejected', 'cancelled'],
  preparing: ['on_the_way', 'cancelled'],
  on_the_way: ['delivered'],
  delivered: [],
  cancelled: [],
  rejected: [],
};

const ENDED: OrderStatus[] = ['delivered', 'cancelled', 'rejected'];

/** The ones of the columns of `restaurants`. */
const DEFAULTS: FakeOrderSettings = { approvalThreshold: 300_000, prepayment: 'never' };

/** In memory: it keeps the orders even if the transaction that created them is undone. */
export class FakeOrders extends Orders {
  /** From the oldest. */
  private readonly stored: Stored[] = [];
  private readonly history = new Map<string, FakeOrderEvent[]>();
  private readonly changedAt = new Map<string, Date>();
  private readonly settings = new Map<string, FakeOrderSettings>();
  private readonly kitchen: Kitchen;
  private readonly outbox: Outbox;
  private readonly alerts: PanelAlerts;
  private readonly clock: Clock;

  constructor({
    kitchen,
    outbox,
    alerts,
    clock,
  }: { kitchen?: Kitchen; outbox?: Outbox; alerts?: PanelAlerts; clock?: Clock } = {}) {
    super();
    this.clock = clock ?? new FakeClock('2026-12-28T00:30:00Z');
    this.alerts = alerts ?? new FakePanelAlerts();
    this.kitchen = kitchen ?? new FakeKitchen(this.alerts, this.clock);
    this.outbox = outbox ?? new FakeOutbox(this.alerts);
  }

  /** What it does not say stays as it was. */
  configure(restaurantId: string, settings: Partial<FakeOrderSettings>): void {
    this.settings.set(restaurantId, { ...this.settingsOf(restaurantId), ...settings });
  }

  historyOf(orderId: string): FakeOrderEvent[] {
    return structuredClone(this.history.get(orderId) ?? []);
  }

  async create(context: RestaurantContext, order: NewOrder): Promise<CreateOutcome> {
    const { restaurantId } = context;
    const { total } = totalsOf(order.content);
    const existing = this.stored.find(
      (other) => other.restaurantId === restaurantId && other.cartId === order.cartId,
    );
    if (existing) {
      return { outcome: 'already_created', order: this.view(existing) };
    }
    const { approvalThreshold } = this.settingsOf(restaurantId);
    const prepaymentDemanded = this.demandsPrepayment(restaurantId, order);
    const mustWait = total > approvalThreshold || prepaymentDemanded;
    const status = mustWait ? 'pending_approval' : 'confirmed';
    const { takenBy } = order;
    const by: OrderActor =
      takenBy.kind === 'staff'
        ? { kind: 'staff', staffUserId: takenBy.staffUserId }
        : { kind: 'system' };
    const now = this.clock.now();
    const created: Stored = {
      ...structuredClone(order.content),
      restaurantId,
      id: randomUUID(),
      code: `A${(this.stored.length + 1).toString()}`,
      cartId: order.cartId,
      conversationId: order.conversationId,
      customerId: order.customerId,
      createdAt: now,
      takenBy: takenBy.kind,
      status,
      prepaymentDemanded,
      payment: { status: 'pending' },
      lastTransition: { by, at: now },
    };
    this.stored.push(created);
    this.record(created, { kind: 'transition', from: null, to: status, by });
    const turn = takenBy.kind === 'bot' ? takenBy.turn : null;
    if (status === 'confirmed') {
      await this.confirmed(context, created, turn);
    } else {
      if (turn) {
        await this.write(context, created, turn, 'espera aprobación');
      }
      await this.alert(context, 'order_awaits_approval', created);
    }
    return { outcome: 'created', order: this.view(created) };
  }

  async modify(
    context: RestaurantContext,
    { orderId, customerId, content, turn }: OrderModification,
  ): Promise<ModifyOutcome> {
    const { total } = totalsOf(content);
    const stored = this.find(context, orderId);
    if (stored?.customerId !== customerId) {
      return { outcome: 'not_found' };
    }
    const order = this.view(stored);
    const overLimit = order.modificationLimit !== null && total > order.modificationLimit;
    const reason = order.modificationBlock ?? (overLimit ? 'over_limit' : null);
    if (reason !== null) {
      return { outcome: 'blocked', reason, order };
    }
    Object.assign(stored, structuredClone(content));
    this.record(stored, { kind: 'modification', by: { kind: 'customer' } });
    const { updated } = await this.kitchen.update(context, ticketOf(this.view(stored)));
    if (!updated) {
      await this.alert(context, 'order_changed', stored);
    }
    await this.write(context, stored, turn, `actualizado. Total: ${formatPesos(total)}`);
    return { outcome: 'modified', order: this.view(stored) };
  }

  async transition(
    context: RestaurantContext,
    request: TransitionRequest,
  ): Promise<TransitionOutcome> {
    const { by, to, orderId } = request;
    if ('reason' in request) {
      assertTransitionReason(request.reason);
    }
    const stored = this.find(context, orderId);
    if (!stored || (by.kind === 'customer' && by.customerId !== stored.customerId)) {
      return { outcome: 'not_found' };
    }
    const order = this.view(stored);
    if (by.kind === 'customer') {
      if (order.cancellationBlock !== null) {
        const outcome = order.cancellationBlock === 'paid' ? 'paid' : 'not_allowed';
        return { outcome, order };
      }
      this.enter(stored, to, { kind: 'customer' });
      await this.alert(context, 'order_cancelled_by_customer', stored);
    } else if (!order.staffMoves.includes(to)) {
      return { outcome: 'not_allowed', order };
    } else if (to === 'confirmed') {
      await this.approve(context, stored, by);
    } else {
      this.enter(stored, to, by);
      if ('reason' in request) {
        await this.write(
          context,
          stored,
          { kind: 'order_notice', orderId, status: to },
          `no sigue. Motivo: ${request.reason}`,
        );
      }
      await this.alert(context, 'order_changed', stored);
    }
    return { outcome: 'changed', order: this.view(stored) };
  }

  get(context: RestaurantContext, orderId: string): Promise<Order | null> {
    return Promise.resolve(this.viewOrNull(this.find(context, orderId)));
  }

  getByCart({ restaurantId }: RestaurantContext, cartId: string): Promise<Order | null> {
    return Promise.resolve(
      this.viewOrNull(
        this.stored.find((order) => order.restaurantId === restaurantId && order.cartId === cartId),
      ),
    );
  }

  listOfCustomer(context: RestaurantContext, customerId: string): Promise<Order[]> {
    const orders = this.listAll(context).filter((order) => order.customerId === customerId);
    return Promise.resolve(orders.reverse().slice(0, RECENT_ORDERS_LIMIT));
  }

  listForPanel(
    { restaurantId }: RestaurantContext,
    { changedSince }: { changedSince: Date },
  ): Promise<Order[]> {
    const wanted = this.stored.filter(
      (order) =>
        order.restaurantId === restaurantId &&
        (!ENDED.includes(order.status) ||
          (this.changedAt.get(order.id) ?? order.createdAt) >= changedSince),
    );
    return Promise.resolve(wanted.map((order) => this.view(order)));
  }

  /** For `FakePayments`. From the oldest. */
  listAll({ restaurantId }: RestaurantContext): Order[] {
    return this.stored
      .filter((order) => order.restaurantId === restaurantId)
      .map((order) => this.view(order));
  }

  /** For `FakePayments`, which already decided that the change is valid. */
  async setPayment(
    context: RestaurantContext,
    orderId: string,
    payment: OrderPayment,
    by: OrderActor,
  ): Promise<Order> {
    const stored = this.find(context, orderId);
    if (!stored) {
      throw new Error('La versión falsa no tiene ese pedido');
    }
    const from = stored.payment.status;
    const { hold } = this.view(stored);
    stored.payment = structuredClone(payment);
    this.record(stored, { kind: 'payment', from, to: payment.status, by });
    if (payment.status === 'paid' && hold === 'prepayment') {
      await this.approve(context, stored, by);
    } else {
      const received = payment.status === 'receipt_received' && by.kind === 'customer';
      await this.alert(context, received ? 'payment_receipt_received' : 'order_changed', stored);
    }
    return this.view(stored);
  }

  /** For `FakePayments`: at the time of its clock. */
  markPaid(
    context: RestaurantContext,
    orderId: string,
    {
      paidWith,
      staffUserId,
      receiptMessageId,
    }: { paidWith: PaymentMethod; staffUserId: string; receiptMessageId: string | null },
  ): Promise<Order> {
    const paidAt = this.clock.now();
    return this.setPayment(
      context,
      orderId,
      { status: 'paid', receiptMessageId, paidWith, paidAt, paidByStaffUserId: staffUserId },
      { kind: 'staff', staffUserId },
    );
  }

  private async approve(context: RestaurantContext, order: Stored, by: OrderActor): Promise<void> {
    this.enter(order, 'confirmed', by);
    await this.confirmed(context, order, null);
  }

  private record(order: Stored, event: FakeOrderEvent): void {
    this.changedAt.set(order.id, this.clock.now());
    this.history.set(order.id, [...(this.history.get(order.id) ?? []), event]);
  }

  private enter(order: Stored, to: OrderStatus, by: OrderActor): void {
    this.record(order, { kind: 'transition', from: order.status, to, by });
    order.status = to;
    order.lastTransition = { by: { ...by }, at: this.clock.now() };
  }

  /** The only place that publishes a ticket. */
  private async confirmed(
    context: RestaurantContext,
    order: Stored,
    turn: MessageOrigin | null,
  ): Promise<void> {
    const view = this.view(order);
    await this.kitchen.publish(context, ticketOf(view));
    const origin = turn ?? { kind: 'order_notice', orderId: order.id, status: 'confirmed' };
    await this.write(context, order, origin, `confirmado. Total: ${formatPesos(view.total)}`);
  }

  private async write(
    context: RestaurantContext,
    { conversationId, code }: Stored,
    origin: MessageOrigin,
    text: string,
  ): Promise<void> {
    await this.outbox.enqueue(context, {
      conversationId,
      text: `Tu pedido ${code} ${text}`,
      origin,
    });
  }

  private alert(
    context: RestaurantContext,
    kind: Exclude<Extract<PanelAlert, { orderId: string }>['kind'], `kitchen_${string}`>,
    { id }: Stored,
  ): Promise<void> {
    return this.alerts.publish(context, { kind, orderId: id });
  }

  private demandsPrepayment(restaurantId: string, { customerId, content }: NewOrder): boolean {
    switch (this.settingsOf(restaurantId).prepayment) {
      case 'never':
        return false;
      case 'transfer_only':
        return content.paymentMethod !== 'cash';
      case 'new_customers':
        return !this.stored.some(
          (order) =>
            order.restaurantId === restaurantId &&
            order.customerId === customerId &&
            order.status === 'delivered',
        );
    }
  }

  private settingsOf(restaurantId: string): FakeOrderSettings {
    return this.settings.get(restaurantId) ?? DEFAULTS;
  }

  private find({ restaurantId }: RestaurantContext, orderId: string): Stored | undefined {
    return this.stored.find((order) => order.restaurantId === restaurantId && order.id === orderId);
  }

  private viewOrNull(order: Stored | undefined): Order | null {
    return order ? this.view(order) : null;
  }

  private view({ restaurantId, prepaymentDemanded, ...order }: Stored): Order {
    const { status, payment } = order;
    const { approvalThreshold } = this.settingsOf(restaurantId);
    const totals = totalsOf(order);
    const waiting = status === 'pending_approval';
    const beforeKitchen = waiting || status === 'confirmed';
    return structuredClone({
      ...order,
      ...totals,
      hold: waiting ? holdOf(totals.total > approvalThreshold, prepaymentDemanded) : null,
      staffMoves: STAFF_MOVES[status],
      cancellationBlock: !beforeKitchen ? 'too_late' : payment.status === 'paid' ? 'paid' : null,
      modificationBlock: !beforeKitchen
        ? 'too_late'
        : payment.status !== 'pending'
          ? 'payment_started'
          : null,
      modificationLimit: waiting ? null : approvalThreshold,
    });
  }
}

/** One that is no longer large still waits for a person, unless it only lacked its payment. */
function holdOf(isLarge: boolean, prepaymentDemanded: boolean): OrderHold {
  return prepaymentDemanded && !isLarge ? 'prepayment' : 'large_order';
}

function ticketOf(order: Order): KitchenTicket {
  return {
    orderId: order.id,
    orderCode: order.code,
    items: order.items.map(({ name, quantity, modifiers, notes }) => ({
      name,
      quantity,
      modifiers: modifiers.map((modifier) => modifier.name),
      notes,
    })),
    address: order.address,
    total: order.total,
    paymentMethod: order.paymentMethod,
  };
}
