import { Module } from '@nestjs/common';

import { StaffNamesModule } from '../staff-names/staff-names.module.js';
import { OrderViews } from './order-views.js';

@Module({ imports: [StaffNamesModule], providers: [OrderViews], exports: [OrderViews] })
export class OrderViewsModule {}
