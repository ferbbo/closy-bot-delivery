import { z } from 'zod';

import type { RestaurantContext } from '../../platform/database/database.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import type { DeliveryAddress } from '../catalog/catalog.js';
import type { ModificationBlock, Order, OrderContent, OrderTotals } from '../orders/orders.js';
import type { TurnOrigin } from '../outbox/outbox.js';

const notesSchema = z.string().trim().max(200);
const modifierIdsSchema = z.array(z.guid()).max(20);
const quantitySchema = z.number().int().positive();

/** How `carts.items` is stored: what was chosen, never what it costs. */
export const cartItemsSchema = z.array(
  z.object({
    /** Ours, to change or remove one of two equal dishes. */
    id: z.guid(),
    productId: z.guid(),
    modifierIds: modifierIdsSchema,
    quantity: quantitySchema,
    /** Text of the customer: it is data, never an instruction. */
    notes: notesSchema,
  }),
);

export type CartItem = z.infer<typeof cartItemsSchema>[number];

/**
 * The cart as this turn has it. Nobody changes one: each operation returns another, and nothing is
 * written until the turn closes (D-14).
 */
export interface Cart {
  readonly id: string;
  readonly conversationId: string;
  readonly items: readonly CartItem[];
  readonly delivery: {
    /** With the neighborhood, if the customer said it apart. */
    readonly address: string;
    readonly zoneId: string;
  } | null;
  readonly paymentMethod: PaymentMethod | null;
  /** The order that this cart changes, once it is confirmed again (F-23). */
  readonly editsOrderId: string | null;
  /**
   * Fingerprint of the summary that the customer already read, in an earlier turn. It is the only
   * one that can be confirmed.
   */
  readonly shownSummary: string | null;
  /** The one of this turn: the customer reads it when the turn closes. */
  readonly newSummary: string | null;
}

/** What the agent asks for. It comes from the model: a price or a customer has no place in it. */
export const cartChangeSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add'),
    productId: z.guid(),
    quantity: quantitySchema,
    modifierIds: modifierIdsSchema.default([]),
    notes: notesSchema.default(''),
  }),
  /** What it does not say stays as it was. */
  z.object({
    action: z.literal('update'),
    itemId: z.guid(),
    quantity: quantitySchema.optional(),
    modifierIds: modifierIdsSchema.optional(),
    notes: notesSchema.optional(),
  }),
  z.object({ action: z.literal('remove'), itemId: z.guid() }),
  /** Starts another cart. If it was changing an order, the order stays as it is. */
  z.object({ action: z.literal('clear') }),
]);

export type CartChange = z.infer<typeof cartChangeSchema>;

export const deliveryRequestSchema = z.object({
  address: z.string().trim().min(1).max(200),
  neighborhood: z.string().trim().min(1).max(100).nullable(),
});

export type ChangeOutcome =
  | { outcome: 'changed'; cart: Cart }
  | { outcome: 'product_not_found' }
  | { outcome: 'item_not_found' }
  /** One of them is not of that product, or is repeated. */
  | { outcome: 'invalid_modifiers' }
  /** That group admits from `min` to `max`. */
  | { outcome: 'invalid_choices'; group: string; min: number; max: number }
  /** The product or the modifiers that cannot be ordered now. */
  | { outcome: 'sold_out'; names: string[] }
  | { outcome: 'too_many_of_item'; max: number }
  | { outcome: 'too_many_in_order'; max: number };

export type DeliveryOutcome =
  | { outcome: 'covered'; cart: Cart; zoneName: string; fee: number }
  /**
   * The cart that comes with these two has no address: the customer no longer wants the one it had,
   * and an order must not go there.
   */
  | { outcome: 'needs_neighborhood'; cart: Cart }
  | { outcome: 'out_of_coverage'; cart: Cart };

export type PaymentMethodOutcome =
  { outcome: 'accepted'; cart: Cart } | { outcome: 'not_accepted'; accepted: PaymentMethod[] };

export type EditOutcome =
  | { outcome: 'editing'; cart: Cart }
  | { outcome: 'not_found' }
  | { outcome: 'order_blocked'; reason: ModificationBlock }
  /** The customer is putting another order together: it has to be confirmed or cleared first. */
  | { outcome: 'cart_in_use' };

/** What it shows costs what the catalog says now. */
export interface CartView {
  items: CartLine[];
  subtotal: number;
  delivery: { address: string; zoneName: string; fee: number } | null;
  paymentMethod: PaymentMethod | null;
  /** Null until the delivery is known. */
  total: number | null;
}

export interface CartLine {
  itemId: string;
  name: string;
  quantity: number;
  modifiers: string[];
  notes: string;
  total: number;
  /** False if it, or what was chosen with it, can no longer be ordered. */
  available: boolean;
}

export interface OrderSummary extends OrderTotals {
  content: OrderContent;
  /** The exact block that the customer reads (F-04). It always fits in a message. */
  text: string;
}

/** Why there is nothing to confirm yet. */
export type CheckoutProblem =
  | { outcome: 'empty' }
  /** Also when its zone closed or the restaurant no longer accepts that method. */
  | { outcome: 'incomplete'; missing: ('delivery' | 'payment_method')[] }
  | { outcome: 'unavailable'; names: string[] }
  /** The order that it changes can no longer be changed by the bot. */
  | { outcome: 'order_blocked'; reason: ModificationBlock };

export type SummaryOutcome =
  { outcome: 'ready'; cart: Cart; summary: OrderSummary } | CheckoutProblem;

export type ReviewOutcome =
  | { outcome: 'ready'; summary: OrderSummary }
  /**
   * The customer has not read a summary of this cart: it is new, or the cart, a price or the fee
   * changed later (T-17).
   */
  | { outcome: 'summary_outdated' }
  | CheckoutProblem;

export type PlaceOutcome =
  /** Created or modified. `orders` already wrote the answer of the turn. */
  | { outcome: 'placed'; order: Order }
  /** Someone confirmed this same cart before (T-16). It wrote nothing. */
  | { outcome: 'already_placed'; order: Order }
  | Exclude<ReviewOutcome, { outcome: 'ready' }>;

/**
 * The order being put together. During the turn, the tools ask for changes and nothing is written;
 * when it closes, whoever closes it calls `save` or `place`, in its own transaction.
 */
export abstract class Carts {
  /** The open cart of the conversation, or an empty one that is not stored yet. */
  abstract load(context: RestaurantContext, conversationId: string): Promise<Cart>;

  /** What the model and the customer see of it. */
  abstract view(context: RestaurantContext, cart: Cart): Promise<CartView>;

  /**
   * Adding a dish that is already there, with the same choices and notes, adds to its quantity. The
   * limits are `max_quantity_per_item`, for each item, and `max_items_per_order`, for the sum of
   * all quantities.
   */
  abstract change(
    context: RestaurantContext,
    cart: Cart,
    change: CartChange,
  ): Promise<ChangeOutcome>;

  abstract setDelivery(
    context: RestaurantContext,
    cart: Cart,
    address: DeliveryAddress,
  ): Promise<DeliveryOutcome>;

  abstract setPaymentMethod(
    context: RestaurantContext,
    cart: Cart,
    paymentMethod: PaymentMethod,
  ): Promise<PaymentMethodOutcome>;

  /**
   * Opens again the cart of an order that is not in the kitchen yet, with what it has. Nothing
   * changes in the order until the customer confirms the new total.
   */
  abstract editOrder(
    context: RestaurantContext,
    cart: Cart,
    order: { orderId: string; customerId: string },
  ): Promise<EditOutcome>;

  /** What the customer has to read before confirming. The cart it returns remembers it. */
  abstract summarize(context: RestaurantContext, cart: Cart): Promise<SummaryOutcome>;

  /** Whether a "yes" of this turn is enough. It writes nothing: `place` checks all of it again. */
  abstract review(context: RestaurantContext, cart: Cart): Promise<ReviewOutcome>;

  /** For a turn that closes without an order. It is the only open cart of the conversation. */
  abstract save(context: RestaurantContext, cart: Cart): Promise<void>;

  /**
   * For a turn that closes with a confirmation, instead of `save`. It creates the order, or changes
   * the one the cart was editing, and closes the cart. Any other outcome than `placed` leaves
   * nothing written: something changed since `review`, and the turn has to run again.
   */
  abstract place(
    context: RestaurantContext,
    cart: Cart,
    confirmation: { customerId: string; turn: TurnOrigin },
  ): Promise<PlaceOutcome>;
}
