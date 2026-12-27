import { Module } from '@nestjs/common';

import { AiModule } from '../../platform/ai/ai.module.js';
import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { notBuiltYet } from '../../platform/not-built-yet.js';
import { Carts } from '../cart/cart.js';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { Orders } from '../orders/orders.js';
import { OrdersModule } from '../orders/orders.module.js';
import { Agent } from './agent.js';
import { FakeAgent } from './fake-agent.js';
import { FakeTurnEffects } from './fake-turn-effects.js';
import { TurnEffects } from './turn-effects.js';

/** They hold the place of the real ones in production until M4.4 connects them (D-45). */
class PendingAgent extends Agent {
  respond = notBuiltYet('El agente todavía no está conectado: lo conecta M4.4');
}

class PendingTurnEffects extends TurnEffects {
  apply = notBuiltYet('El agente todavía no está conectado: lo conecta M4.4');
}

/** Elsewhere the turn runs with an agent that always answers the same, and says so (D-107). */
@Module({
  imports: [AiModule, CartModule, CatalogModule, OrdersModule],
  providers: [
    {
      provide: Agent,
      inject: [APP_CONFIG, AppLogger],
      useFactory: ({ NODE_ENV }: AppConfig, logger: AppLogger): Agent => {
        if (NODE_ENV === 'production') {
          return new PendingAgent();
        }
        logger.for('Agent').warn('El agente todavía es de prueba: responde siempre el mismo texto');
        return new FakeAgent();
      },
    },
    {
      provide: TurnEffects,
      inject: [APP_CONFIG, Carts, Orders],
      useFactory: ({ NODE_ENV }: AppConfig, carts: Carts, orders: Orders): TurnEffects =>
        NODE_ENV === 'production'
          ? new PendingTurnEffects()
          : new FakeTurnEffects({ carts, orders }),
    },
  ],
  exports: [Agent, TurnEffects],
})
export class AgentModule {}
