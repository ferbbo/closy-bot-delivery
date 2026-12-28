import { Module } from '@nestjs/common';

import { AiModule } from '../../platform/ai/ai.module.js';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { Agent } from './agent.js';
import { AgentTools } from './agent-tools.js';
import { ModelAgent } from './loop/model-agent.js';
import { CartTurnEffects } from './tools/cart-turn-effects.js';
import { RestaurantTools } from './tools/restaurant-tools.js';
import { TurnEffects } from './turn-effects.js';

/** The same agent in every environment: outside production, what may be fake is its model (D-130). */
@Module({
  imports: [AiModule, CartModule, CatalogModule, OrdersModule],
  providers: [
    { provide: Agent, useClass: ModelAgent },
    { provide: AgentTools, useClass: RestaurantTools },
    { provide: TurnEffects, useClass: CartTurnEffects },
  ],
  exports: [Agent, TurnEffects],
})
export class AgentModule {}
