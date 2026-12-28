import { z } from 'zod';

import type { RestaurantContext } from '../../platform/database/database.js';
import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  TakenBy,
} from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import type { TurnOrigin } from '../outbox/outbox.js';

/** Copied from the menu, as everything in an order: changing the menu does not change the order. */
export interface OrderItem {
  productId: string;
  name: string;
  /** Of one unit, without its modifiers. */
  unitPrice: number;
  quantity: number;
  modifiers: ChosenModifier[];
  /** Text of the customer: it is data, and whoever shows it escapes it. */
  notes: string;
}

/** How `order_items.modifiers` is stored. Each one is chosen once, for every unit of the item. */
export const chosenModifiersSchema = z.array(
  z.object({
    modifierId: z.guid(),
    name: z.string(),
    additionalPrice: z.number().int().nonnegative(),
  }),
);

export type ChosenModifier = z.infer<typeof chosenModifiersSchema>[number];

/** What the customer confirms. `cart` prepares it from the catalog: no price comes from the model. */
export interface OrderContent {
  items: OrderItem[];
  address: string;
  deliveryZoneId: string;
  deliveryFee: number;
  /** How they plan to pay. It does not stop the kitchen. */
  paymentMethod: PaymentMethod;
}

export interface OrderTotals {
  subtotal: number;
  /** With the delivery fee. */
  total: number;
}

export function itemTotalOf({ unitPrice, modifiers, quantity }: OrderItem): number {
  const extras = modifiers.reduce((sum, { additionalPrice }) => sum + additionalPrice, 0);
  return (unitPrice + extras) * quantity;
}

/** The only sum of an order: the summary, the order and the ticket show the same figure. */
export function totalsOf({ items, deliveryFee }: OrderContent): OrderTotals {
  const subtotal = items.reduce((sum, item) => sum + itemTotalOf(item), 0);
  const amounts = items.flatMap(({ unitPrice, modifiers }) => [
    unitPrice,
    ...modifiers.map(({ additionalPrice }) => additionalPrice),
  ]);
  const isValid =
    items.length > 0 &&
    items.every(({ quantity }) => Number.isInteger(quantity) && quantity > 0) &&
    [...amounts, subtotal, deliveryFee].every(
      (amount) => Number.isSafeInteger(amount) && amount >= 0,
    );
  if (!isValid) {
    throw new SafeError('Un pedido necesita platos, y valores enteros que no sean negativos');
  }
  return { subtotal, total: subtotal + deliveryFee };
}

/**
 * Why an order waits for approval. A large one, over `restaurants.manual_approval_threshold`, needs
 * a person even if it is paid. One held for its payment is approved by marking it paid (D-22).
 *
 * Whether it must be paid first is decided when it is created, and stays: neither a new policy nor
 * another order of the customer changes it. Its size counts as it is now, after a modification.
 */
export type OrderHold = 'large_order' | 'prepayment';

export type OrderPayment =
  | { status: Extract<PaymentStatus, 'pending'> }
  | { status: Extract<PaymentStatus, 'receipt_received'>; receiptMessageId: string }
  | {
      status: Extract<PaymentStatus, 'paid'>;
      receiptMessageId: string | null;
      paidWith: PaymentMethod;
      paidAt: Date;
      paidByStaffUserId: string;
    };

export type OrderActor =
  { kind: 'system' } | { kind: 'customer' } | { kind: 'staff'; staffUserId: string };

export interface Order extends OrderContent, OrderTotals {
  id: string;
  /** Short, to say it aloud. Unique within the restaurant. */
  code: string;
  cartId: string;
  conversationId: string;
  customerId: string;
  createdAt: Date;
  takenBy: TakenBy;
  status: OrderStatus;
  /** Only while it is `pending_approval`. */
  hold: OrderHold | null;
  payment: OrderPayment;
  /** Who left it in its status, and when. */
  lastTransition: { by: OrderActor; at: Date };
  /** What the panel may offer now, in the order of the table of transitions. */
  staffMoves: OrderStatus[];
  /** Null if the bot may cancel it for the customer. Otherwise, why a person decides. */
  cancellationBlock: 'too_late' | 'paid' | null;
  /** Null if the bot may change it for the customer. Otherwise, why a person decides. */
  modificationBlock: 'too_late' | 'payment_started' | null;
  /**
   * The most it may cost after a change by the bot: beyond it, a confirmed order would skip its
   * approval. Null without a limit, because it still waits for approval.
   */
  modificationLimit: number | null;
}

export interface NewOrder {
  /** An order per cart: that is what makes a repeated "yes" harmless. */
  cartId: string;
  conversationId: string;
  customerId: string;
  content: OrderContent;
  /** With the bot, the message about the order is the answer of that turn (D-16). */
  takenBy: { kind: 'bot'; turn: TurnOrigin } | { kind: 'staff'; staffUserId: string };
}

export type CreateOutcome =
  | { outcome: 'created'; order: Order }
  /** That cart already had this order, which stays as it was. */
  | { outcome: 'already_created'; order: Order };

export interface OrderModification {
  orderId: string;
  /** From the turn, never from the model: the order of someone else is not found (T-29). */
  customerId: string;
  /** Complete, not only what changes. */
  content: OrderContent;
  turn: TurnOrigin;
}

export type ModifyOutcome =
  | { outcome: 'modified'; order: Order }
  | { outcome: 'blocked'; reason: ModificationBlock; order: Order }
  | { outcome: 'not_found' };

export type ModificationBlock = NonNullable<Order['modificationBlock']> | 'over_limit';

/** Written in the panel, and the customer reads it in the notice. */
export const transitionReasonSchema = z.string().trim().min(1).max(200);

/** Whoever takes a reason from the panel validates it before: here it is a mistake in our code. */
export function assertTransitionReason(reason: string): void {
  if (!transitionReasonSchema.safeParse(reason).success) {
    throw new SafeError('Falta un motivo válido para cancelar o rechazar el pedido');
  }
}

/** What each one may ask for. The table of transitions says if the order admits it now. */
export type TransitionRequest = { orderId: string } & (
  | {
      by: { kind: 'staff'; staffUserId: string };
      to: Extract<OrderStatus, 'confirmed' | 'preparing' | 'on_the_way' | 'delivered'>;
    }
  | {
      by: { kind: 'staff'; staffUserId: string };
      to: Extract<OrderStatus, 'cancelled' | 'rejected'>;
      reason: string;
    }
  | {
      /** From the turn, never from the model. */
      by: { kind: 'customer'; customerId: string };
      to: Extract<OrderStatus, 'cancelled'>;
    }
);

export type TransitionOutcome =
  | { outcome: 'changed'; order: Order }
  /** Not from its current status, or someone did it before: the order says which and who (T-20). */
  | { outcome: 'not_allowed'; order: Order }
  /** The customer wants to cancel an order that is paid: a person solves the refund. */
  | { outcome: 'paid'; order: Order }
  | { outcome: 'not_found' };

/**
 * The only life cycle of an order (docs/modelo-de-datos.md). Everything works inside the
 * transaction it receives, and locks the conversation before the order: `Outbox.lockConversation`.
 *
 * Each change leaves its row in the history and a single alert: the one of the kitchen if it
 * publishes or updates the ticket, and otherwise one of `orders`. A cancelled order keeps its
 * ticket: whoever shows it reads the status of the order. It never escalates: whoever calls it
 * reads the result and does.
 */
export abstract class Orders {
  /**
   * It enters `confirmed`, or `pending_approval` if there is a reason to hold it. With the bot, it
   * always writes the answer of the turn: the confirmation, or that it waits and for what.
   */
  abstract create(context: RestaurantContext, order: NewOrder): Promise<CreateOutcome>;

  /**
   * Changes an order that is not in the kitchen yet (F-23), without changing its status. It updates
   * the ticket, if there is one, and answers the turn with the new total.
   */
  abstract modify(
    context: RestaurantContext,
    modification: OrderModification,
  ): Promise<ModifyOutcome>;

  /**
   * The only transition, for the panel and for the agent. Entering `confirmed` publishes the ticket
   * and tells the customer; so does a cancellation or a rejection by the restaurant, with its
   * reason. When the customer cancels, it alerts the panel and the turn answers.
   */
  abstract transition(
    context: RestaurantContext,
    request: TransitionRequest,
  ): Promise<TransitionOutcome>;

  /** For the panel. Null if this restaurant has no such order. */
  abstract get(context: RestaurantContext, orderId: string): Promise<Order | null>;

  /** The order that came out of a cart, if any. */
  abstract getByCart(context: RestaurantContext, cartId: string): Promise<Order | null>;

  /** The last `RECENT_ORDERS_LIMIT` of that customer, from the newest. */
  abstract listOfCustomer(context: RestaurantContext, customerId: string): Promise<Order[]>;

  /**
   * What the panel works with: every order that has not ended, however old, and the ones that ended
   * but changed since that moment, or their payment did. From the oldest.
   */
  abstract listForPanel(
    context: RestaurantContext,
    options: { changedSince: Date },
  ): Promise<Order[]>;
}
