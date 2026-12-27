import { Injectable } from '@nestjs/common';

import type { RestaurantContext } from '../../../platform/database/database.js';
import { Carts } from '../../cart/cart.js';
import { Orders } from '../../orders/orders.js';
import { type ApplyOutcome, TurnEffects, type TurnToApply } from '../turn-effects.js';

const OUTDATED: ApplyOutcome = { outcome: 'outdated' };

/**
 * It decides nothing: the carts and the orders check everything again, and any difference with what
 * the tools saw undoes the turn.
 */
@Injectable()
export class CartTurnEffects extends TurnEffects {
  constructor(
    private readonly carts: Carts,
    private readonly orders: Orders,
  ) {
    super();
  }

  async apply(
    context: RestaurantContext,
    { customerId, origin, ending, changes }: TurnToApply,
  ): Promise<ApplyOutcome> {
    if (changes.cancelledOrderId !== null) {
      const { outcome } = await this.orders.transition(context, {
        orderId: changes.cancelledOrderId,
        by: { kind: 'customer', customerId },
        to: 'cancelled',
      });
      if (outcome !== 'changed') {
        return OUTDATED;
      }
    }
    if (ending.kind === 'confirm') {
      const placed = await this.carts.place(context, ending.cart, { customerId, turn: origin });
      if (placed.outcome !== 'placed') {
        return OUTDATED;
      }
      const isLarge = placed.order.hold === 'large_order';
      return { outcome: 'applied', answered: true, escalation: isLarge ? 'large_order' : null };
    }
    if (changes.cart) {
      await this.carts.save(context, changes.cart);
    }
    return { outcome: 'applied', answered: false, escalation: null };
  }
}
