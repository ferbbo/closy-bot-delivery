import type { RestaurantContext } from '../../platform/database/database.js';
import type { Carts } from '../cart/cart.js';
import { FakeCarts } from '../cart/fake-carts.js';
import { FakeCatalog } from '../catalog/fake-catalog.js';
import { FakeOrders } from '../orders/fake-orders.js';
import type { Orders } from '../orders/orders.js';
import { type ApplyOutcome, TurnEffects, type TurnToApply } from './turn-effects.js';

/** It applies the changes on the services it receives, unless the test prepares an outcome. */
export class FakeTurnEffects extends TurnEffects {
  /** What it was asked to apply, in order. It keeps it even if the transaction is undone. */
  readonly turns: TurnToApply[] = [];
  private readonly prepared: ApplyOutcome[] = [];
  private readonly carts: Carts;
  private readonly orders: Orders;

  constructor({ carts, orders }: { carts?: Carts; orders?: Orders } = {}) {
    super();
    this.orders = orders ?? new FakeOrders();
    this.carts = carts ?? new FakeCarts({ catalog: new FakeCatalog(), orders: this.orders });
  }

  /** It applies nothing, and gives these outcomes. */
  answerNext(...outcomes: ApplyOutcome[]): void {
    this.prepared.push(...outcomes);
  }

  async apply(context: RestaurantContext, turn: TurnToApply): Promise<ApplyOutcome> {
    this.turns.push(turn);
    const prepared = this.prepared.shift();
    if (prepared) {
      return prepared;
    }
    const { customerId, origin, ending, changes } = turn;
    if (changes.cancelledOrderId !== null) {
      const { outcome } = await this.orders.transition(context, {
        orderId: changes.cancelledOrderId,
        by: { kind: 'customer', customerId },
        to: 'cancelled',
      });
      if (outcome !== 'changed') {
        return { outcome: 'outdated' };
      }
    }
    if (ending.kind === 'confirm') {
      const placed = await this.carts.place(context, ending.cart, { customerId, turn: origin });
      return placed.outcome === 'placed'
        ? {
            outcome: 'applied',
            answered: true,
            escalation: placed.order.hold === 'large_order' ? 'large_order' : null,
          }
        : { outcome: 'outdated' };
    }
    if (changes.cart) {
      await this.carts.save(context, changes.cart);
    }
    return { outcome: 'applied', answered: false, escalation: null };
  }
}
