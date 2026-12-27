import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { Clock } from '../../platform/clock/clock.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { Catalog, type DeliveryAddress, type DeliveryZone } from '../catalog/catalog.js';
import {
  itemTotalOf,
  type ModificationBlock,
  type Order,
  type OrderContent,
  Orders,
} from '../orders/orders.js';
import type { TurnOrigin } from '../outbox/outbox.js';
import {
  type Cart,
  type CartChange,
  type CartItem,
  cartItemsSchema,
  Carts,
  type CartView,
  type ChangeOutcome,
  type CheckoutProblem,
  type DeliveryOutcome,
  type EditOutcome,
  type OrderSummary,
  type PaymentMethodOutcome,
  type PlaceOutcome,
  type ReviewOutcome,
  type SummaryOutcome,
} from './cart.js';
import {
  inOneLine,
  isSameDish,
  type ItemChoice,
  type PricedItem,
  priceItem,
  problemOf,
} from './cart-items.js';
import { fingerprintOf, summaryOf } from './order-summary.js';

@Injectable()
export class PostgresCarts extends Carts {
  constructor(
    private readonly catalog: Catalog,
    private readonly orders: Orders,
    private readonly clock: Clock,
  ) {
    super();
  }

  async load(context: RestaurantContext, conversationId: string): Promise<Cart> {
    const { tx, restaurantId } = context;
    const stored = await tx.cart.findFirst({
      where: { restaurantId, conversationId, closedAt: null },
      select: {
        id: true,
        items: true,
        address: true,
        deliveryZoneId: true,
        paymentMethod: true,
        summaryFingerprint: true,
      },
    });
    if (!stored) {
      return emptyCart(conversationId);
    }
    const items = cartItemsSchema.safeParse(stored.items);
    if (!items.success) {
      throw new SafeError('El carrito guardado no es válido');
    }
    const { id, address, deliveryZoneId: zoneId, paymentMethod, summaryFingerprint } = stored;
    // An open cart that already has an order is a change of that order (D-72).
    const order = await this.orders.getByCart(context, id);
    return {
      id,
      conversationId,
      items: items.data,
      delivery: address !== null && zoneId !== null ? { address, zoneId } : null,
      paymentMethod,
      editsOrderId: order?.id ?? null,
      shownSummary: summaryFingerprint,
      newSummary: null,
    };
  }

  async view(context: RestaurantContext, cart: Cart): Promise<CartView> {
    const items = await this.priced(context, cart);
    const zone = await this.zoneOf(context, cart);
    const subtotal = items.reduce((sum, { item }) => sum + itemTotalOf(item), 0);
    return {
      items: items.map(({ id, item, available }) => ({
        itemId: id,
        name: item.name,
        quantity: item.quantity,
        modifiers: item.modifiers.map(({ name }) => name),
        notes: item.notes,
        total: itemTotalOf(item),
        available,
      })),
      subtotal,
      delivery:
        cart.delivery && zone
          ? { address: cart.delivery.address, zoneName: zone.name, fee: zone.fee }
          : null,
      paymentMethod: cart.paymentMethod,
      total: zone ? subtotal + zone.fee : null,
    };
  }

  async change(context: RestaurantContext, cart: Cart, change: CartChange): Promise<ChangeOutcome> {
    if (change.action === 'clear') {
      return { outcome: 'changed', cart: emptyCart(cart.conversationId) };
    }
    if (change.action === 'add') {
      const { productId, modifierIds } = change;
      const dish = { productId, modifierIds, notes: inOneLine(change.notes) };
      const equal = cart.items.find((item) => isSameDish(item, dish));
      const quantity = change.quantity + (equal?.quantity ?? 0);
      return this.put(context, cart, equal?.id ?? randomUUID(), { ...dish, quantity });
    }
    const item = cart.items.find(({ id }) => id === change.itemId);
    if (!item) {
      return { outcome: 'item_not_found' };
    }
    if (change.action === 'remove') {
      const items = cart.items.filter((other) => other !== item);
      return { outcome: 'changed', cart: { ...cart, items } };
    }
    return this.put(context, cart, item.id, {
      productId: item.productId,
      quantity: change.quantity ?? item.quantity,
      modifierIds: change.modifierIds ?? item.modifierIds,
      notes: change.notes === undefined ? item.notes : inOneLine(change.notes),
    });
  }

  async setDelivery(
    context: RestaurantContext,
    cart: Cart,
    asked: DeliveryAddress,
  ): Promise<DeliveryOutcome> {
    const address = inOneLine(asked.address);
    const neighborhood = asked.neighborhood === null ? null : inOneLine(asked.neighborhood);
    const quote = await this.catalog.quoteDelivery(context, { address, neighborhood });
    if (quote.outcome !== 'covered') {
      return { outcome: quote.outcome, cart: { ...cart, delivery: null } };
    }
    const { id: zoneId, name: zoneName, fee } = quote.zone;
    const delivery = {
      address: neighborhood === null ? address : `${address}, ${neighborhood}`,
      zoneId,
    };
    return { outcome: 'covered', cart: { ...cart, delivery }, zoneName, fee };
  }

  async setPaymentMethod(
    context: RestaurantContext,
    cart: Cart,
    paymentMethod: PaymentMethod,
  ): Promise<PaymentMethodOutcome> {
    const { paymentMethods: accepted } = await this.settingsOf(context);
    return accepted.includes(paymentMethod)
      ? { outcome: 'accepted', cart: { ...cart, paymentMethod } }
      : { outcome: 'not_accepted', accepted };
  }

  async editOrder(
    context: RestaurantContext,
    cart: Cart,
    { orderId, customerId }: { orderId: string; customerId: string },
  ): Promise<EditOutcome> {
    const order = await this.orders.get(context, orderId);
    if (order?.customerId !== customerId) {
      return { outcome: 'not_found' };
    }
    if (order.modificationBlock !== null) {
      return { outcome: 'order_blocked', reason: order.modificationBlock };
    }
    if (cart.editsOrderId === orderId) {
      return { outcome: 'editing', cart };
    }
    if (cart.items.length > 0) {
      return { outcome: 'cart_in_use' };
    }
    return {
      outcome: 'editing',
      cart: {
        id: order.cartId,
        conversationId: cart.conversationId,
        items: order.items.map(({ productId, modifiers, quantity, notes }) => ({
          id: randomUUID(),
          productId,
          modifierIds: modifiers.map(({ modifierId }) => modifierId),
          quantity,
          notes,
        })),
        delivery: { address: order.address, zoneId: order.deliveryZoneId },
        paymentMethod: order.paymentMethod,
        editsOrderId: orderId,
        shownSummary: null,
        newSummary: null,
      },
    };
  }

  async summarize(context: RestaurantContext, cart: Cart): Promise<SummaryOutcome> {
    const result = await this.checkout(context, cart);
    return result.outcome === 'ready'
      ? {
          outcome: 'ready',
          cart: { ...cart, newSummary: result.fingerprint },
          summary: result.summary,
        }
      : result;
  }

  async review(context: RestaurantContext, cart: Cart): Promise<ReviewOutcome> {
    const result = await this.checkout(context, cart);
    if (result.outcome !== 'ready') {
      return result;
    }
    return result.fingerprint === cart.shownSummary
      ? { outcome: 'ready', summary: result.summary }
      : { outcome: 'summary_outdated' };
  }

  async save({ tx, restaurantId }: RestaurantContext, cart: Cart): Promise<void> {
    const { id, conversationId, delivery, editsOrderId } = cart;
    const now = this.clock.now();
    // First, because the database admits only one open cart for each conversation.
    await tx.cart.updateMany({
      where: { restaurantId, conversationId, closedAt: null, id: { not: id } },
      data: { closedAt: now, updatedAt: now },
    });
    const data = {
      conversationId,
      items: [...cart.items],
      address: delivery?.address ?? null,
      deliveryZoneId: delivery?.zoneId ?? null,
      paymentMethod: cart.paymentMethod,
      summaryFingerprint: cart.newSummary ?? cart.shownSummary,
      closedAt: null,
      updatedAt: now,
    };
    // Only changing an order opens a closed cart again (D-72).
    const { count: updated } = await tx.cart.updateMany({
      where: {
        restaurantId,
        id,
        ...(editsOrderId === null ? { conversationId, closedAt: null } : {}),
      },
      data,
    });
    if (updated > 0) {
      return;
    }
    const { count: created } = await tx.cart.createMany({
      data: { restaurantId, id, createdAt: now, ...data },
      skipDuplicates: true,
    });
    if (created === 0) {
      throw new SafeError('El carrito ya se cerró, o la conversación tiene otro abierto');
    }
  }

  async place(
    context: RestaurantContext,
    cart: Cart,
    { customerId, turn }: { customerId: string; turn: TurnOrigin },
  ): Promise<PlaceOutcome> {
    const reviewed = await this.review(context, cart);
    // The cart of an order that is being changed was already closed once, by that order: that alone
    // does not mean that this change was confirmed.
    if (reviewed.outcome !== 'ready' && cart.editsOrderId !== null) {
      return reviewed;
    }
    if (reviewed.outcome !== 'ready' || !(await this.lockShown(context, cart))) {
      const order = await this.orderOfClosed(context, cart);
      if (order) {
        return { outcome: 'already_placed', order };
      }
      return reviewed.outcome === 'ready' ? { outcome: 'summary_outdated' } : reviewed;
    }
    const result = await this.confirm(context, cart, {
      content: reviewed.summary.content,
      customerId,
      turn,
    });
    if (result.outcome === 'placed') {
      const now = this.clock.now();
      const { restaurantId, tx } = context;
      await tx.cart.update({
        where: { restaurantId_id: { restaurantId, id: cart.id }, closedAt: null },
        data: { closedAt: now, updatedAt: now },
        select: { id: true },
      });
    }
    return result;
  }

  private async confirm(
    context: RestaurantContext,
    { id: cartId, conversationId, editsOrderId }: Cart,
    { content, customerId, turn }: { content: OrderContent; customerId: string; turn: TurnOrigin },
  ): Promise<PlaceOutcome> {
    if (editsOrderId === null) {
      const { outcome, order } = await this.orders.create(context, {
        cartId,
        conversationId,
        customerId,
        content,
        takenBy: { kind: 'bot', turn },
      });
      return { outcome: outcome === 'created' ? 'placed' : 'already_placed', order };
    }
    const result = await this.orders.modify(context, {
      orderId: editsOrderId,
      customerId,
      content,
      turn,
    });
    switch (result.outcome) {
      case 'modified':
        return { outcome: 'placed', order: result.order };
      case 'blocked':
        return { outcome: 'order_blocked', reason: result.reason };
      case 'not_found':
        throw new SafeError('El pedido que cambia este carrito no es de ese cliente');
    }
  }

  /**
   * Of two confirmations at once, only one gets it: the other waits here, and then it is closed. It
   * refuses a cart with a newer summary. One that another turn changed without a summary is kept
   * away by the lease of the turn, which whoever closes it checks first (D-75).
   */
  private async lockShown(
    { tx, restaurantId }: RestaurantContext,
    { id, conversationId, shownSummary }: Cart,
  ): Promise<boolean> {
    const locked = await tx.$queryRaw<unknown[]>`
      SELECT id FROM carts
      WHERE restaurant_id = ${restaurantId}::uuid AND id = ${id}::uuid
        AND conversation_id = ${conversationId}::uuid
        AND closed_at IS NULL AND summary_fingerprint = ${shownSummary}
      FOR NO KEY UPDATE`;
    return locked.length > 0;
  }

  /** What came out of the cart, if somebody already placed it. */
  private async orderOfClosed(context: RestaurantContext, { id }: Cart): Promise<Order | null> {
    const { tx, restaurantId } = context;
    const closed = await tx.cart.findFirst({
      where: { restaurantId, id, closedAt: { not: null } },
      select: { id: true },
    });
    return closed ? this.orders.getByCart(context, id) : null;
  }

  /** The item, new or changed, if the menu and the limits admit it. */
  private async put(
    context: RestaurantContext,
    cart: Cart,
    itemId: string,
    choice: ItemChoice,
  ): Promise<ChangeOutcome> {
    const products = await this.catalog.listProducts(context);
    const product = products.find(({ id }) => id === choice.productId);
    if (!product) {
      return { outcome: 'product_not_found' };
    }
    const problem = problemOf(product, choice.modifierIds);
    if (problem) {
      return problem;
    }
    const { maxQuantityPerItem, maxItemsPerOrder } = await this.settingsOf(context);
    if (choice.quantity > maxQuantityPerItem) {
      return { outcome: 'too_many_of_item', max: maxQuantityPerItem };
    }
    const item: CartItem = { id: itemId, ...choice };
    const items = cart.items.some(({ id }) => id === itemId)
      ? cart.items.map((other) => (other.id === itemId ? item : other))
      : [...cart.items, item];
    if (items.reduce((sum, { quantity }) => sum + quantity, 0) > maxItemsPerOrder) {
      return { outcome: 'too_many_in_order', max: maxItemsPerOrder };
    }
    return { outcome: 'changed', cart: { ...cart, items } };
  }

  /** The only check before an order: the summary, the review and the confirmation pass through it. */
  private async checkout(
    context: RestaurantContext,
    cart: Cart,
  ): Promise<{ outcome: 'ready'; summary: OrderSummary; fingerprint: string } | CheckoutProblem> {
    if (cart.items.length === 0) {
      return { outcome: 'empty' };
    }
    const { delivery, paymentMethod, editsOrderId } = cart;
    const zone = await this.zoneOf(context, cart);
    const { paymentMethods } = await this.settingsOf(context);
    const isAccepted = paymentMethod !== null && paymentMethods.includes(paymentMethod);
    if (!delivery || !zone || !isAccepted) {
      return {
        outcome: 'incomplete',
        missing: [
          ...(delivery && zone ? [] : (['delivery'] as const)),
          ...(isAccepted ? [] : (['payment_method'] as const)),
        ],
      };
    }
    const items = await this.priced(context, cart);
    const names = items.flatMap(({ item, available }) => (available ? [] : [item.name]));
    if (names.length > 0) {
      return { outcome: 'unavailable', names: [...new Set(names)] };
    }
    const summary = summaryOf({
      items: items.map(({ item }) => item),
      address: delivery.address,
      deliveryZoneId: zone.id,
      deliveryFee: zone.fee,
      paymentMethod,
    });
    const reason = await this.blockOf(context, editsOrderId, summary.total);
    if (reason !== null) {
      return { outcome: 'order_blocked', reason };
    }
    return { outcome: 'ready', summary, fingerprint: fingerprintOf(summary.content, editsOrderId) };
  }

  private async blockOf(
    context: RestaurantContext,
    orderId: string | null,
    total: number,
  ): Promise<ModificationBlock | null> {
    const order = orderId === null ? null : await this.orders.get(context, orderId);
    if (!order) {
      return null;
    }
    const { modificationBlock, modificationLimit } = order;
    const isOverLimit = modificationLimit !== null && total > modificationLimit;
    return modificationBlock ?? (isOverLimit ? 'over_limit' : null);
  }

  private async priced(context: RestaurantContext, { items }: Cart): Promise<PricedItem[]> {
    const products = new Map(
      (await this.catalog.listProducts(context)).map((product) => [product.id, product]),
    );
    return items.map((item) => {
      const product = products.get(item.productId);
      if (!product) {
        // Nobody deletes one: what leaves the menu is sold out (D-55).
        throw new SafeError('Un plato del carrito ya no está en el catálogo');
      }
      return priceItem(item, product);
    });
  }

  /** Undefined too if it closed after the customer gave the address. */
  private async zoneOf(
    context: RestaurantContext,
    { delivery }: Cart,
  ): Promise<DeliveryZone | undefined> {
    if (!delivery) {
      return undefined;
    }
    const zones = await this.catalog.listDeliveryZones(context);
    return zones.find(({ id }) => id === delivery.zoneId);
  }

  private settingsOf({ tx, restaurantId }: RestaurantContext) {
    return tx.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { paymentMethods: true, maxQuantityPerItem: true, maxItemsPerOrder: true },
    });
  }
}

function emptyCart(conversationId: string): Cart {
  return {
    id: randomUUID(),
    conversationId,
    items: [],
    delivery: null,
    paymentMethod: null,
    editsOrderId: null,
    shownSummary: null,
    newSummary: null,
  };
}
