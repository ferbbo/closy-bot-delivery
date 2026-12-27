import { randomUUID } from 'node:crypto';

import type { FakeKitchen } from '../../../src/modules/kitchen/fake-kitchen.js';
import type { FakeOutbox } from '../../../src/modules/outbox/fake-outbox.js';
import type { TurnOrigin } from '../../../src/modules/outbox/outbox.js';
import type {
  NewOrder,
  Order,
  OrderActor,
  OrderContent,
  Orders,
  TransitionRequest,
} from '../../../src/modules/orders/orders.js';
import type { FakePanelAlerts } from '../../../src/platform/alerts/fake-panel-alerts.js';
import type { PanelAlert } from '../../../src/platform/alerts/panel-alerts.js';
import type { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type {
  OrderStatus,
  PaymentStatus,
  PrepaymentPolicy,
} from '../../../src/platform/database/generated/enums.js';
import type { ContractHarness } from './harness.js';

/** What `order_events` says, without its detail. */
export type HistoryEntry =
  | { kind: 'transition'; from: OrderStatus | null; to: OrderStatus; by: OrderActor }
  | { kind: 'modification'; by: OrderActor }
  | { kind: 'payment'; from: PaymentStatus; to: PaymentStatus; by: OrderActor };

/** A cart ready to become an order. */
export type Draft = Omit<NewOrder, 'takenBy'>;

export interface OrdersHarness extends ContractHarness {
  orders: Orders;
  /** The ones the orders use. The kitchen publishes to the same alerts. */
  kitchen: FakeKitchen;
  outbox: FakeOutbox;
  alerts: FakePanelAlerts;
  clock: FakeClock;
  /** By default, 300.000 and never. */
  configure: (
    restaurantId: string,
    settings: { approvalThreshold?: number; prepayment?: PrepaymentPolicy },
  ) => Promise<void>;
  createStaffUser: (restaurantId: string) => Promise<string>;
  /** With the content of `exampleContent`, and of a new customer unless it says whose. */
  createDraft: (
    restaurantId: string,
    customer?: { customerId: string; conversationId: string },
  ) => Promise<Draft>;
  historyOf: (restaurantId: string, orderId: string) => Promise<HistoryEntry[]>;
}

/** 62.000 of food and 5.000 of delivery. */
export const EXAMPLE_TOTAL = 67_000;

export function exampleContent(ids: {
  burgerId: string;
  cheeseId: string;
  friesId: string;
  zoneId: string;
}): OrderContent {
  return {
    items: [
      {
        productId: ids.burgerId,
        name: 'Hamburguesa',
        unitPrice: 24_000,
        quantity: 2,
        modifiers: [{ modifierId: ids.cheeseId, name: 'Queso', additionalPrice: 3_000 }],
        notes: 'Sin cebolla',
      },
      {
        productId: ids.friesId,
        name: 'Papas',
        unitPrice: 8_000,
        quantity: 1,
        modifiers: [],
        notes: '',
      },
    ],
    address: 'Calle 1 # 2-3, Centro',
    deliveryZoneId: ids.zoneId,
    deliveryFee: 5_000,
    paymentMethod: 'cash',
  };
}

export const newTurn = (): TurnOrigin => ({ kind: 'turn', turnId: randomUUID(), tokens: 90 });

type StaffRequest = Extract<TransitionRequest, { by: { kind: 'staff' } }>;

/** The steps that the tests of orders and payments share, in one restaurant. */
export function orderSteps(harness: OrdersHarness, restaurantId: string) {
  const { orders, kitchen, outbox, alerts, clock } = harness;

  const steps = {
    create: async (
      draft: Draft,
      takenBy: NewOrder['takenBy'] = { kind: 'bot', turn: newTurn() },
    ): Promise<Order> => {
      clock.advance(1_000);
      const { order } = await harness.inRestaurant(restaurantId, (context) =>
        orders.create(context, { ...draft, takenBy }),
      );
      return order;
    },

    transition: (request: TransitionRequest, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) => orders.transition(context, request)),

    move: (orderId: string, staffUserId: string, to: StaffRequest['to']) => {
      const by = { kind: 'staff', staffUserId } as const;
      return steps.transition(
        to === 'cancelled' || to === 'rejected'
          ? { orderId, by, to, reason: 'Se acabó el pan' }
          : { orderId, by, to },
      );
    },

    /** Through the statuses that lead there. */
    moveThrough: async (orderId: string, staffUserId: string, statuses: StaffRequest['to'][]) => {
      for (const to of statuses) {
        clock.advance(1_000);
        const { outcome } = await steps.move(orderId, staffUserId, to);
        if (outcome !== 'changed') {
          throw new Error(`El pedido no pasó a ${to}: ${outcome}`);
        }
      }
    },

    get: async (orderId: string): Promise<Order> => {
      const order = await harness.inRestaurant(restaurantId, (context) =>
        orders.get(context, orderId),
      );
      if (!order) {
        throw new Error('El pedido no existe');
      }
      return order;
    },

    history: (orderId: string) => harness.historyOf(restaurantId, orderId),

    messages: (conversationId: string) =>
      outbox.messages.filter((message) => message.conversationId === conversationId),

    tickets: (orderId: string) =>
      kitchen.tickets.flatMap(({ ticket }) => (ticket.orderId === orderId ? [ticket] : [])),

    alerts: (orderId: string): PanelAlert['kind'][] =>
      alerts.published.flatMap(({ alert }) =>
        'orderId' in alert && alert.orderId === orderId ? [alert.kind] : [],
      ),
  };
  return steps;
}
