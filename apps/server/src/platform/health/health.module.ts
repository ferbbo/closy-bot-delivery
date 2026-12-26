import { type DynamicModule, Module } from '@nestjs/common';

import { HealthController, PROCESS_NAME, type ProcessName } from './health.controller.js';

@Module({ controllers: [HealthController] })
export class HealthModule {
  static forProcess(name: ProcessName): DynamicModule {
    return { module: HealthModule, providers: [{ provide: PROCESS_NAME, useValue: name }] };
  }
}
