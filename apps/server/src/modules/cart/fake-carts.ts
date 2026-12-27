import { randomUUID } from 'node:crypto';

import { MESSAGE_TEXT_LIMIT } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import { formatPesos } from '../../platform/text/pesos.js';
import type { Catalog, DeliveryAddress, DeliveryZone, Product } from '../catalog/catalog.js';
import {
  itemTotalOf,
  type ModificationBlock,
  type OrderItem,
  type Orders,
  totalsOf,
} from '../orders/orders.js';
import type { TurnOrigin } from '../outbox/outbox.js';
import {
  type Cart,
  type CartChange,
  type CartItem,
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

export interface FakeCartSettings {
  paymentMethods: PaymentMethod[];
  maxQuantityPerItem: number;
  maxItemsPerOrder: number;
}

interface Stored {
  restaurantId: string;
  cart: Cart;
  open: boolean;
}

const DEFAULTS: FakeCartSettings = {
  paymentMethods: ['cash', 'nequi', 'transfer'],
  maxQuantityPerItem: 20,
  maxItemsPerOrder: 50,
};

type AddOrUpdate = Omit<CartItem, 'id'>;

/** In memory: it keeps the carts even if the transaction that saved them is undone. */
export class FakeCarts extends Carts {
  private readonly stored = new Map<string, Stored>();
  private readonly settings = new Map<string, FakeCartSettings>();
  private readonly catalog: Catalog;
  private readonly orders: Orders;

  constructor({ catalog, orders }: { catalog: Catalog; orders: Orders }) {
    super();
    this.catalog = catalog;
    this.orders = orders;
  }

  /** What it does not say stays as it was. */
  configure(restaurantId: string, settings: Partial<FakeCartSettings>): void {
    this.settings.set(restaurantId, { ...this.settingsOf(restaurantId), ...settings });
  }

  load({ restaurantId }: RestaurantContext, conversationId: string): Promise<Cart> {
    const found = [...this.stored.values()].find(
      (other) =>
        other.open &&
        other.restaurantId === restaurantId &&
        other.cart.conversationId === conversationId,
    );
    return Promise.resolve(found ? structuredClone(found.cart) : emptyCart(conversationId));
  }

  async view(context: RestaurantContext, cart: Cart): Promise<CartView> {
    const lines = await this.priced(context, cart);
    const zone = await this.zoneOf(context, cart);
    const subtotal = lines.reduce((sum, { item }) => sum + itemTotalOf(item), 0);
    return {
      items: lines.map(({ id, item, available }) => ({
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
      const { productId, quantity, modifierIds, notes } = change;
      const equal = cart.items.find((item) => isSameDish(item, change));
      return this.put(context, cart, equal?.id ?? randomUUID(), {
        productId,
        modifierIds,
        notes,
        quantity: quantity + (equal?.quantity ?? 0),
      });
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
      notes: change.notes ?? item.notes,
    });
  }

  async setDelivery(
    context: RestaurantContext,
    cart: Cart,
    { address, neighborhood }: DeliveryAddress,
  ): Promise<DeliveryOutcome> {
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

  setPaymentMethod(
    { restaurantId }: RestaurantContext,
    cart: Cart,
    paymentMethod: PaymentMethod,
  ): Promise<PaymentMethodOutcome> {
    const { paymentMethods } = this.settingsOf(restaurantId);
    return Promise.resolve(
      paymentMethods.includes(paymentMethod)
        ? { outcome: 'accepted', cart: { ...cart, paymentMethod } }
        : { outcome: 'not_accepted', accepted: [...paymentMethods] },
    );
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
    if (result.outcome !== 'ready') {
      return result;
    }
    const { summary, fingerprint } = result;
    return { outcome: 'ready', summary, cart: { ...cart, newSummary: fingerprint } };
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

  save({ restaurantId }: RestaurantContext, cart: Cart): Promise<void> {
    for (const other of this.stored.values()) {
      if (other.cart.conversationId === cart.conversationId) {
        other.open = false;
      }
    }
    const { shownSummary, newSummary } = cart;
    this.stored.set(cart.id, {
      restaurantId,
      open: true,
      cart: structuredClone({
        ...cart,
        shownSummary: newSummary ?? shownSummary,
        newSummary: null,
      }),
    });
    return Promise.resolve();
  }

  async place(
    context: RestaurantContext,
    cart: Cart,
    { customerId, turn }: { customerId: string; turn: TurnOrigin },
  ): Promise<PlaceOutcome> {
    const reviewed = await this.review(context, cart);
    const stored = this.stored.get(cart.id);
    if (stored && !stored.open) {
      const order = await this.orders.getByCart(context, cart.id);
      if (order) {
        return { outcome: 'already_placed', order };
      }
    }
    if (reviewed.outcome !== 'ready') {
      return reviewed;
    }
    // Closed before waiting for the order: of two at once, the second one finds it closed.
    if (stored) {
      stored.open = false;
    }
    const { content } = reviewed.summary;
    if (cart.editsOrderId === null) {
      const { outcome, order } = await this.orders.create(context, {
        cartId: cart.id,
        conversationId: cart.conversationId,
        customerId,
        content,
        takenBy: { kind: 'bot', turn },
      });
      return { outcome: outcome === 'created' ? 'placed' : 'already_placed', order };
    }
    const result = await this.orders.modify(context, {
      orderId: cart.editsOrderId,
      customerId,
      content,
      turn,
    });
    switch (result.outcome) {
      case 'modified':
        return { outcome: 'placed', order: result.order };
      case 'blocked':
        // In Postgres, undoing the transaction leaves it open again.
        if (stored) {
          stored.open = true;
        }
        return { outcome: 'order_blocked', reason: result.reason };
      case 'not_found':
        throw new Error('El pedido que cambia este carrito no es de ese cliente');
    }
  }

  /** The item, new or changed, if the menu and the limits admit it. */
  private async put(
    context: RestaurantContext,
    cart: Cart,
    itemId: string,
    chosen: AddOrUpdate,
  ): Promise<ChangeOutcome> {
    const product = (await this.catalog.listProducts(context)).find(
      ({ id }) => id === chosen.productId,
    );
    if (!product) {
      return { outcome: 'product_not_found' };
    }
    const problem = choiceProblem(product, chosen.modifierIds);
    if (problem) {
      return problem;
    }
    const { maxQuantityPerItem, maxItemsPerOrder } = this.settingsOf(context.restaurantId);
    if (chosen.quantity > maxQuantityPerItem) {
      return { outcome: 'too_many_of_item', max: maxQuantityPerItem };
    }
    const item: CartItem = { id: itemId, ...chosen, modifierIds: [...chosen.modifierIds] };
    const items = cart.items.some(({ id }) => id === itemId)
      ? cart.items.map((other) => (other.id === itemId ? item : other))
      : [...cart.items, item];
    if (items.reduce((sum, { quantity }) => sum + quantity, 0) > maxItemsPerOrder) {
      return { outcome: 'too_many_in_order', max: maxItemsPerOrder };
    }
    return { outcome: 'changed', cart: { ...cart, items } };
  }

  private async checkout(
    context: RestaurantContext,
    cart: Cart,
  ): Promise<{ outcome: 'ready'; summary: OrderSummary; fingerprint: string } | CheckoutProblem> {
    if (cart.items.length === 0) {
      return { outcome: 'empty' };
    }
    const lines = await this.priced(context, cart);
    const zone = await this.zoneOf(context, cart);
    const { delivery, paymentMethod } = cart;
    const isAccepted =
      paymentMethod !== null &&
      this.settingsOf(context.restaurantId).paymentMethods.includes(paymentMethod);
    if (!delivery || !zone || !isAccepted) {
      return {
        outcome: 'incomplete',
        missing: [
          ...(delivery && zone ? [] : (['delivery'] as const)),
          ...(isAccepted ? [] : (['payment_method'] as const)),
        ],
      };
    }
    const names = lines.flatMap(({ item, available }) => (available ? [] : [item.name]));
    if (names.length > 0) {
      return { outcome: 'unavailable', names };
    }
    const content = {
      items: lines.map(({ item }) => item),
      address: delivery.address,
      deliveryZoneId: zone.id,
      deliveryFee: zone.fee,
      paymentMethod,
    };
    const totals = totalsOf(content);
    const reason = await this.blockOf(context, cart, totals.total);
    if (reason !== null) {
      return { outcome: 'order_blocked', reason };
    }
    return {
      outcome: 'ready',
      summary: { content, ...totals, text: textOf({ content, ...totals }) },
      fingerprint: JSON.stringify([cart.editsOrderId, content]),
    };
  }

  private async blockOf(
    context: RestaurantContext,
    { editsOrderId }: Cart,
    total: number,
  ): Promise<ModificationBlock | null> {
    const order = editsOrderId === null ? null : await this.orders.get(context, editsOrderId);
    if (!order) {
      return null;
    }
    const { modificationBlock, modificationLimit } = order;
    return (
      modificationBlock ??
      (modificationLimit !== null && total > modificationLimit ? 'over_limit' : null)
    );
  }

  /** Each item with its names and prices of now. */
  private async priced(
    context: RestaurantContext,
    { items }: Cart,
  ): Promise<{ id: string; item: OrderItem; available: boolean }[]> {
    const products = await this.catalog.listProducts(context);
    return items.map(({ id, productId, modifierIds, quantity, notes }) => {
      const product = products.find((candidate) => candidate.id === productId);
      if (!product) {
        // Nobody deletes one: what leaves the menu is sold out (D-55).
        throw new Error('Un plato del carrito ya no está en el catálogo');
      }
      const chosen = modifiersOf(product).filter((modifier) => modifierIds.includes(modifier.id));
      return {
        id,
        item: {
          productId,
          name: product.name,
          unitPrice: product.price,
          quantity,
          modifiers: chosen.map(({ id: modifierId, name, additionalPrice }) => ({
            modifierId,
            name,
            additionalPrice,
          })),
          notes,
        },
        available: choiceProblem(product, modifierIds) === undefined,
      };
    });
  }

  private async zoneOf(
    context: RestaurantContext,
    { delivery }: Cart,
  ): Promise<DeliveryZone | undefined> {
    const zones = await this.catalog.listDeliveryZones(context);
    return zones.find(({ id }) => id === delivery?.zoneId);
  }

  private settingsOf(restaurantId: string): FakeCartSettings {
    return this.settings.get(restaurantId) ?? DEFAULTS;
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

function isSameDish(item: CartItem, other: Omit<AddOrUpdate, 'quantity'>): boolean {
  return (
    item.productId === other.productId &&
    item.notes === other.notes &&
    [...item.modifierIds].sort().join() === [...other.modifierIds].sort().join()
  );
}

function modifiersOf(product: Product) {
  return product.modifierGroups.flatMap(({ modifiers }) => modifiers);
}

function choiceProblem(product: Product, modifierIds: string[]): ChangeOutcome | undefined {
  const chosen = modifiersOf(product).filter(({ id }) => modifierIds.includes(id));
  if (chosen.length !== modifierIds.length) {
    return { outcome: 'invalid_modifiers' };
  }
  const names = [product, ...chosen].flatMap(({ name, available }) => (available ? [] : [name]));
  if (names.length > 0) {
    return { outcome: 'sold_out', names };
  }
  for (const { name, minChoices, maxChoices, modifiers } of product.modifierGroups) {
    const count = modifiers.filter(({ id }) => modifierIds.includes(id)).length;
    if (count < minChoices || count > maxChoices) {
      return { outcome: 'invalid_choices', group: name, min: minChoices, max: maxChoices };
    }
  }
  return undefined;
}

/** The notes give way if it does not fit in a message. */
function textOf({ content, total }: Omit<OrderSummary, 'text'>): string {
  const write = (withNotes: boolean) =>
    [
      ...content.items.map((item) => {
        const details = [...item.modifiers.map(({ name }) => name), withNotes ? item.notes : ''];
        const extras = details.filter(Boolean).join(', ');
        const name = extras ? `${item.name} (${extras})` : item.name;
        return `${item.quantity.toString()} × ${name}: ${formatPesos(itemTotalOf(item))}`;
      }),
      `Domicilio a ${content.address}: ${formatPesos(content.deliveryFee)}`,
      `Total: ${formatPesos(total)}`,
    ].join('\n');
  const complete = write(true);
  return complete.length <= MESSAGE_TEXT_LIMIT ? complete : write(false);
}
