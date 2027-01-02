import { Get, Query } from '@nestjs/common';

import { ValidPipe } from '../../panel/http/valid-pipe.js';
import { Clock } from '../../platform/clock/clock.js';
import { Database } from '../../platform/database/database.js';
import { AdminController } from '../access/admin-controller.js';
import type { BusinessesMonth } from '../api.js';
import { businessMetrics } from './business-metrics.js';
import { monthOf, monthSchema, periodOf } from './month.js';

@AdminController('businesses')
export class BusinessesController {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /** Without a month, the current one. */
  @Get()
  async list(
    @Query('month', new ValidPipe(monthSchema.optional())) asked?: string,
  ): Promise<BusinessesMonth> {
    const currentMonth = monthOf(this.clock.now());
    const month = asked ?? currentMonth;
    const period = periodOf(month);
    const [usage, orders] = await Promise.all([
      this.database.readBusinessUsage(period),
      this.database.readBusinessOrders(period),
    ]);
    return { month, currentMonth, businesses: businessMetrics(usage, orders) };
  }
}
