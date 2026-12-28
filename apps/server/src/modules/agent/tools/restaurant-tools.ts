import { Injectable } from '@nestjs/common';

import { Decider } from '../../../platform/ai/decider.js';
import type { ToolCall } from '../../../platform/ai/language-model.js';
import { Clock } from '../../../platform/clock/clock.js';
import { DECISION_LIMIT_MS, TOOL_LIMIT_MS } from '../../../platform/config/limits.js';
import { Database, type RestaurantContext } from '../../../platform/database/database.js';
import { AppLogger } from '../../../platform/logging/app-logger.js';
import { SafeError } from '../../../platform/logging/safe-error.js';
import { formatPesos } from '../../../platform/text/pesos.js';
import { type Cart, type CartChange, Carts, type CheckoutProblem } from '../../cart/cart.js';
import { Catalog, type DeliveryAddress, type Product } from '../../catalog/catalog.js';
import { type Order, Orders } from '../../orders/orders.js';
import type { AgentTurn, TurnChanges } from '../agent.js';
import { AgentTools, type ToolOutcome, type ToolSession } from '../agent-tools.js';
import { ORDERING_TOOLS, parseToolCall, type ValidToolCall } from '../tool-arguments.js';
import { readBusinessInfo } from './business-info.js';
import {
  answerInContext,
  CONFIRMATION_QUESTION,
  CONFIRMATION_THRESHOLD,
  readAnswer,
} from './confirmation.js';
import { TOOL_DEFINITIONS } from './tool-definitions.js';
import { done, passedToPerson, REASON_OF_BLOCK, refused } from './tool-outcomes.js';
import {
  cartView,
  orderView,
  PAYMENT_METHOD_NAMES,
  productView,
  shortProductView,
  withoutMarksInside,
} from './tool-views.js';

/** Dishes of a search that the model reads, from the one that is most like it. */
const SEARCH_RESULTS_LIMIT = 8;

/** Dishes to offer instead of one that is sold out. */
const ALTERNATIVES_LIMIT = 5;

interface Services {
  database: Database;
  catalog: Catalog;
  carts: Carts;
  orders: Orders;
  decider: Decider;
  clock: Clock;
  logger: AppLogger;
}

/** The tools of the agent on the services of the other modules, which decide every rule. */
@Injectable()
export class RestaurantTools extends AgentTools {
  readonly definitions = TOOL_DEFINITIONS;
  private readonly services: Services;

  constructor(
    database: Database,
    catalog: Catalog,
    carts: Carts,
    orders: Orders,
    decider: Decider,
    clock: Clock,
    logger: AppLogger,
  ) {
    super();
    const log = logger.for(RestaurantTools.name);
    this.services = { database, catalog, carts, orders, decider, clock, logger: log };
  }

  async open(turn: AgentTurn): Promise<ToolSession> {
    const { database, carts, orders } = this.services;
    return withinLimit(
      database.withRestaurant(turn.restaurant.id, async (context) => {
        let cart = await carts.load(context, turn.conversationId);
        if (cart.editsOrderId !== null) {
          const order = await orders.get(context, cart.editsOrderId);
          if (!order || !isInProgress(order)) {
            // It can never be confirmed, and what the customer asks for now is something else.
            cart = await emptied(carts, context, cart);
          }
        }
        const view = cartView(await carts.view(context, cart), cart.editsOrderId !== null);
        return new RestaurantToolSession(turn, this.services, cart, JSON.stringify(view));
      }),
    );
  }
}

class RestaurantToolSession implements ToolSession {
  summary: string | null = null;
  private isCartChanged = false;
  private cancelledOrderId: string | null = null;
  /** The order whose change this turn dropped, until it is opened again. */
  private abandonedOrderId: string | null = null;
  /** What the decider said of this turn: asked again, it could change its mind. */
  private decision: boolean | null = null;

  constructor(
    private readonly turn: AgentTurn,
    private readonly services: Services,
    private current: Cart,
    readonly cart: string,
  ) {}

  get changes(): TurnChanges {
    return {
      cart: this.isCartChanged ? this.current : null,
      cancelledOrderId: this.cancelledOrderId,
    };
  }

  async run(call: ToolCall): Promise<ToolOutcome> {
    const parsed = parseToolCall({ ...call, arguments: withoutMarksInside(call.arguments) });
    if (!parsed.ok) {
      return parsed.problem === 'unknown_tool'
        ? refused('unknown_tool')
        : refused('invalid_arguments', { fields: parsed.fields });
    }
    if (ORDERING_TOOLS.has(parsed.call.name) && !this.turn.acceptsOrders) {
      return refused('restaurant_closed');
    }
    const outcome = await this.answer(parsed.call);
    if (outcome.ending?.kind === 'escalate') {
      // The customer reads the notice instead: this summary would count as read (D-76).
      this.dropSummary();
    }
    return outcome;
  }

  private answer(call: ValidToolCall): Promise<ToolOutcome> {
    switch (call.name) {
      case 'buscar_producto':
        return this.read((context) => this.search(context, call.arguments.query));
      case 'ver_menu':
        return this.read((context) => this.showMenu(context, call.arguments.category));
      case 'consultar_negocio':
        return this.read(async (context) =>
          done(await readBusinessInfo(context, this.services.catalog, this.services.clock.now())),
        );
      case 'modificar_carrito':
        return this.read((context) => this.changeCart(context, call.arguments.change));
      case 'fijar_entrega':
        return this.read((context) => this.setDelivery(context, call.arguments));
      case 'fijar_pago':
        return this.read((context) => this.setPayment(context, call.arguments.paymentMethod));
      case 'resumen_pedido':
        return this.read((context) => this.summarize(context));
      case 'confirmar_pedido':
        return this.confirm();
      case 'modificar_pedido':
        return this.read((context) => this.editOrder(context, call.arguments.orderCode));
      case 'estado_pedido':
        return this.read((context) => this.showOrders(context, call.arguments.orderCode));
      case 'cancelar_pedido':
        return this.read((context) => this.cancelOrder(context, call.arguments.orderCode));
      case 'pedir_humano':
        return Promise.resolve({
          ...done({}),
          ending: { kind: 'escalate', reason: call.arguments.reason },
        });
    }
  }

  /** Its own short transaction: none stays open while a provider is called (rule 7). */
  private read<T>(work: (context: RestaurantContext) => Promise<T>): Promise<T> {
    return withinLimit(this.services.database.withRestaurant(this.turn.restaurant.id, work));
  }

  // To consult.

  private async search(context: RestaurantContext, query: string): Promise<ToolOutcome> {
    const { catalog } = this.services;
    const { products, soldOut } = await catalog.searchMenu(context, query);
    const more = products.length - SEARCH_RESULTS_LIMIT;
    return done({
      products: products.slice(0, SEARCH_RESULTS_LIMIT).map(productView),
      ...(more > 0 && { more }),
      ...(soldOut.length > 0 && { soldOut }),
      ...(products.length === 0 && { categories: categoriesOf(await catalog.getMenu(context)) }),
    });
  }

  private async showMenu(
    context: RestaurantContext,
    category: string | null,
  ): Promise<ToolOutcome> {
    const menu = await this.services.catalog.getMenu(context);
    if (menu.length === 0) {
      return refused('empty_menu');
    }
    const categories = categoriesOf(menu);
    const productsOf = (name: string) => menu.filter((product) => product.category === name);
    if (category === null) {
      return done({
        categories: categories.map((name) => ({
          name,
          products: productsOf(name).map(shortProductView),
        })),
      });
    }
    const found = categories.find((name) => isSameText(name, category));
    return found === undefined
      ? refused('category_not_found', { categories })
      : done({ category: found, products: productsOf(found).map(productView) });
  }

  // Of the cart.

  private async changeCart(context: RestaurantContext, change: CartChange): Promise<ToolOutcome> {
    const { carts } = this.services;
    const before = this.current;
    if (change.action === 'add' && this.abandonedOrderId !== null) {
      // It would be a second order, and the customer may only want to replace the dishes (F-23).
      const order = await this.services.orders.get(context, this.abandonedOrderId);
      return refused('change_abandoned', { order: order && orderView(order) });
    }
    const result = await carts.change(context, before, change);
    switch (result.outcome) {
      case 'changed':
        if (change.action === 'clear') {
          this.abandonedOrderId = before.editsOrderId ?? this.abandonedOrderId;
        }
        return this.keep(context, result.cart);
      case 'product_not_found':
      case 'item_not_found':
        return refused(result.outcome);
      case 'too_many_of_item':
      case 'too_many_in_order':
        return refused(result.outcome, { max: result.max });
      case 'invalid_modifiers':
      case 'invalid_choices':
      case 'sold_out': {
        const { outcome, ...details } = result;
        const productId =
          change.action === 'add'
            ? change.productId
            : before.items.find(({ id }) => 'itemId' in change && id === change.itemId)?.productId;
        return refused(outcome, { ...details, ...(await this.instead(context, productId)) });
      }
    }
  }

  /** What can be chosen of that dish, or others like it if it is sold out. */
  private async instead(
    context: RestaurantContext,
    productId: string | undefined,
  ): Promise<object> {
    const { catalog } = this.services;
    const menu = await catalog.getMenu(context);
    const offered = menu.find(({ id }) => id === productId);
    if (offered) {
      return { product: productView(offered) };
    }
    const soldOut = (await catalog.listProducts(context)).find(({ id }) => id === productId);
    const alternatives = menu
      .filter(({ category }) => category === soldOut?.category)
      .slice(0, ALTERNATIVES_LIMIT);
    return alternatives.length > 0
      ? { alternatives: alternatives.map(productView) }
      : { categories: categoriesOf(menu) };
  }

  private async setDelivery(
    context: RestaurantContext,
    address: DeliveryAddress,
  ): Promise<ToolOutcome> {
    const result = await this.services.carts.setDelivery(context, this.current, address);
    if (result.outcome === 'covered') {
      return this.keep(context, result.cart);
    }
    // The address that it had is no longer the one that the customer wants.
    if (this.current.delivery !== null) {
      this.replace(result.cart);
    }
    return refused(result.outcome);
  }

  private async setPayment(
    context: RestaurantContext,
    paymentMethod: keyof typeof PAYMENT_METHOD_NAMES,
  ): Promise<ToolOutcome> {
    const result = await this.services.carts.setPaymentMethod(context, this.current, paymentMethod);
    if (result.outcome === 'not_accepted') {
      return refused(result.outcome, {
        accepted: result.accepted.map((method) => PAYMENT_METHOD_NAMES[method]),
      });
    }
    return this.keep(context, result.cart);
  }

  // Of the summary and the confirmation.

  private async summarize(context: RestaurantContext): Promise<ToolOutcome> {
    const result = await this.services.carts.summarize(context, this.current);
    if (result.outcome !== 'ready') {
      return this.notReady(context, result);
    }
    const { content, subtotal, total, text } = result.summary;
    this.current = result.cart;
    this.isCartChanged = true;
    this.summary = text;
    return done({
      subtotal: formatPesos(subtotal),
      deliveryFee: formatPesos(content.deliveryFee),
      total: formatPesos(total),
      ...(await this.whichOrder(context)),
    });
  }

  /** The summary does not say if it is of another order or of a change, and the customer has to know. */
  private async whichOrder(context: RestaurantContext): Promise<object> {
    const note = 'El sistema agrega el resumen al final de tu mensaje. Pregunta si lo confirma.';
    if (this.current.editsOrderId !== null) {
      return { note: `${note} Dile que es el cambio de un pedido que ya hizo.` };
    }
    const others = (await this.ordersOfCustomer(context)).filter(isInProgress);
    return others.length === 0
      ? { note }
      : {
          note: `${note} Dile que es un pedido aparte del que ya tiene en curso.`,
          apartFrom: others.map(({ code }) => code),
        };
  }

  private async confirm(): Promise<ToolOutcome> {
    const { carts } = this.services;
    const reviewed = await this.read(async (context) => {
      const review = await carts.review(context, this.current);
      switch (review.outcome) {
        case 'ready':
          return review;
        case 'summary_outdated':
          return refused('summary_not_read');
        case 'empty':
          return this.nothingToConfirm(context);
        default:
          return this.notReady(context, review);
      }
    });
    if ('ok' in reviewed) {
      return reviewed;
    }
    if (!(await this.isConfirmed(reviewed.summary.text))) {
      return refused('not_a_clear_yes');
    }
    // `orders` writes the answer. The cart goes in the ending, and it is not saved apart.
    const cart = this.current;
    this.isCartChanged = false;
    return { ...done({}), ending: { kind: 'confirm', cart } };
  }

  /** The code decides alone if it is sure; only what is not clear goes to the decider (T-15). */
  private async isConfirmed(summary: string): Promise<boolean> {
    const answer = readAnswer(this.turn, summary);
    if (answer !== 'unclear') {
      return answer === 'yes';
    }
    this.decision ??= await this.askDecider();
    return this.decision;
  }

  private async askDecider(): Promise<boolean> {
    const { decider, logger } = this.services;
    const decision = await decider.decide({
      question: CONFIRMATION_QUESTION,
      subject: { text: answerInContext(this.turn) },
      timeoutMs: this.turn.deadline.remainingMs(DECISION_LIMIT_MS),
    });
    if (!decision.ok) {
      const { restaurant, conversationId, turnId } = this.turn;
      logger.warn('El decisor no respondió: el pedido queda sin confirmar', {
        restaurant_id: restaurant.id,
        conversation_id: conversationId,
        turn_id: turnId,
        reason: decision.failure.reason,
      });
      return false;
    }
    return decision.value.probability >= CONFIRMATION_THRESHOLD;
  }

  /** A second «sí» finds the cart already closed: the order is there (T-16). */
  private async nothingToConfirm(context: RestaurantContext): Promise<ToolOutcome> {
    const order = (await this.ordersOfCustomer(context)).find(isInProgress);
    return order ? done({ alreadyConfirmed: orderView(order) }) : refused('empty');
  }

  private async notReady(
    context: RestaurantContext,
    problem: CheckoutProblem,
  ): Promise<ToolOutcome> {
    switch (problem.outcome) {
      case 'empty':
        return refused('empty');
      case 'incomplete':
        return refused('incomplete', { missing: problem.missing });
      case 'unavailable':
        return refused('unavailable', { names: problem.names });
      case 'order_blocked':
        // A smaller change of a large one is still possible; the others can never be confirmed.
        if (problem.reason !== 'over_limit') {
          this.replace(await emptied(this.services.carts, context, this.current));
        }
        return passedToPerson(REASON_OF_BLOCK[problem.reason]);
    }
  }

  // Of the orders.

  private async editOrder(
    context: RestaurantContext,
    orderCode: string | null,
  ): Promise<ToolOutcome> {
    const found = await this.findOrder(context, orderCode);
    if ('ok' in found) {
      return found;
    }
    const result = await this.services.carts.editOrder(context, this.current, {
      orderId: found.id,
      customerId: this.turn.customerId,
    });
    switch (result.outcome) {
      case 'editing':
        this.abandonedOrderId = null;
        return this.keep(context, result.cart);
      case 'order_blocked':
        return passedToPerson(REASON_OF_BLOCK[result.reason]);
      case 'not_found':
        return refused('order_not_found');
      case 'cart_in_use':
        return refused('cart_in_use');
    }
  }

  private async showOrders(
    context: RestaurantContext,
    orderCode: string | null,
  ): Promise<ToolOutcome> {
    const orders = await this.ordersOfCustomer(context);
    if (orderCode !== null) {
      const order = orders.find(hasCode(orderCode));
      return order ? done({ orders: [orderView(order)] }) : refused('order_not_found');
    }
    const inProgress = orders.filter(isInProgress);
    // Without any, the last one: they may ask why it was cancelled, or say that they paid it.
    const shown = inProgress.length > 0 ? inProgress : orders.slice(0, 1);
    return done({ orders: shown.map(orderView) });
  }

  private async cancelOrder(
    context: RestaurantContext,
    orderCode: string | null,
  ): Promise<ToolOutcome> {
    const order = await this.findOrder(context, orderCode);
    if ('ok' in order) {
      return order;
    }
    if (orderCode === null && this.current.items.length > 0 && this.turn.acceptsOrders) {
      // «No, cancélalo» may be about the cart, and a cancelled order does not come back.
      return refused('cart_or_order', { order: orderView(order) });
    }
    if (order.cancellationBlock !== null) {
      return passedToPerson(REASON_OF_BLOCK[order.cancellationBlock]);
    }
    if (this.cancelledOrderId !== null) {
      return refused('one_cancellation_at_a_time');
    }
    this.cancelledOrderId = order.id;
    if (this.abandonedOrderId === order.id) {
      // What comes next can only be another order.
      this.abandonedOrderId = null;
    }
    if (this.current.editsOrderId === order.id) {
      // Only saved if this turn had changed it: the next one drops it on its own.
      this.current = await emptied(this.services.carts, context, this.current);
      this.dropSummary();
    }
    return done({ cancelled: order.code });
  }

  /** One that is still in progress. The code is the one that the customer said, if they did. */
  private async findOrder(
    context: RestaurantContext,
    orderCode: string | null,
  ): Promise<Order | ToolOutcome> {
    const orders = await this.ordersOfCustomer(context);
    if (orderCode !== null) {
      const order = orders.find(hasCode(orderCode));
      if (!order) {
        return refused('order_not_found');
      }
      return isInProgress(order) ? order : refused('order_is_over', { order: orderView(order) });
    }
    const [order, ...others] = orders.filter(isInProgress);
    if (!order) {
      return refused('no_order_in_progress');
    }
    return others.length === 0
      ? order
      : refused('which_order', { orders: [order, ...others].map(orderView) });
  }

  /** Only theirs, from the newest (T-29), with what this turn already prepared. */
  private async ordersOfCustomer(context: RestaurantContext): Promise<Order[]> {
    const orders = await this.services.orders.listOfCustomer(context, this.turn.customerId);
    return orders.map((order) =>
      order.id === this.cancelledOrderId ? { ...order, status: 'cancelled', hold: null } : order,
    );
  }

  /** The cart as a tool left it, for the model to go on from it. */
  private async keep(context: RestaurantContext, cart: Cart): Promise<ToolOutcome> {
    const hadSummary = this.summary !== null;
    if (!hasSameContent(cart, this.current)) {
      this.replace(cart);
    }
    const view = await this.services.carts.view(context, this.current);
    return done({
      cart: cartView(view, this.current.editsOrderId !== null),
      ...(hadSummary &&
        this.summary === null && {
          note: 'El resumen de antes ya no sirve: usa resumen_pedido otra vez.',
        }),
    });
  }

  /** Another cart to save. The summary of this turn, if any, is of the one before (T-17). */
  private replace(cart: Cart): void {
    this.current = cart;
    this.isCartChanged = true;
    this.dropSummary();
  }

  private dropSummary(): void {
    this.current = { ...this.current, newSummary: null };
    this.summary = null;
  }
}

/**
 * Postgres cuts a query on its own later, and here nothing is written: what is still running is of
 * no use to anyone. The turn fails and is repeated.
 */
async function withinLimit<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new SafeError('Una herramienta tardó más de lo permitido'));
    }, TOOL_LIMIT_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

function hasSameContent(one: Cart, other: Cart): boolean {
  const contentOf = ({ id, items, delivery, paymentMethod, editsOrderId }: Cart) =>
    JSON.stringify([id, items, delivery, paymentMethod, editsOrderId]);
  return contentOf(one) === contentOf(other);
}

async function emptied(carts: Carts, context: RestaurantContext, cart: Cart): Promise<Cart> {
  const result = await carts.change(context, cart, { action: 'clear' });
  if (result.outcome !== 'changed') {
    throw new SafeError('El carrito no se pudo vaciar');
  }
  return result.cart;
}

function isInProgress({ status }: Order): boolean {
  return status !== 'delivered' && status !== 'cancelled' && status !== 'rejected';
}

/** «#k382» and «K 382» are K382. */
function hasCode(said: string): (order: Order) => boolean {
  const plain = (code: string) => code.replaceAll(/[^\p{L}\p{N}]/gu, '').toUpperCase();
  return ({ code }) => plain(code) === plain(said);
}

/** Without looking at capitals or accents. In Spanish, «ñ» would be another letter than «n». */
function isSameText(one: string, other: string): boolean {
  return one.trim().localeCompare(other, 'en', { sensitivity: 'base' }) === 0;
}

/** In the order of the menu. */
function categoriesOf(menu: Product[]): string[] {
  return [...new Set(menu.map(({ category }) => category))];
}
