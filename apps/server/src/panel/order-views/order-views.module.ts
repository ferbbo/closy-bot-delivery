import { Module } from '@nestjs/common';

import { OrderViews } from './order-views.js';

@Module({ providers: [OrderViews], exports: [OrderViews] })
export class OrderViewsModule {}
