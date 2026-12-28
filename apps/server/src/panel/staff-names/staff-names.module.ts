import { Module } from '@nestjs/common';

import { StaffNames } from './staff-names.js';

@Module({ providers: [StaffNames], exports: [StaffNames] })
export class StaffNamesModule {}
