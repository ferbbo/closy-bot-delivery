import { Module } from '@nestjs/common';

import { Catalog } from './catalog.js';
import { PostgresCatalog } from './postgres-catalog.js';

@Module({
  providers: [{ provide: Catalog, useClass: PostgresCatalog }],
  exports: [Catalog],
})
export class CatalogModule {}
