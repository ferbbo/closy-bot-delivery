import { type DynamicModule, Module } from '@nestjs/common';

import { Database } from './database.js';

@Module({})
export class DatabaseModule {
  static forUrl(url: string | undefined): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [{ provide: Database, useFactory: () => new Database(url) }],
      exports: [Database],
    };
  }
}
