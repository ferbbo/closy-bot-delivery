import { Module } from '@nestjs/common';

import { Kitchen } from './kitchen.js';
import { PanelDestination } from './panel-destination.js';
import { PostgresKitchen } from './postgres-kitchen.js';
import { TicketDestination } from './ticket-destination.js';

@Module({
  providers: [
    { provide: TicketDestination, useClass: PanelDestination },
    { provide: Kitchen, useClass: PostgresKitchen },
  ],
  exports: [Kitchen],
})
export class KitchenModule {}
