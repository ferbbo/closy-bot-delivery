import { Controller, Get, Inject } from '@nestjs/common';

export const PROCESS_NAME = Symbol('PROCESS_NAME');

export type ProcessName = 'api' | 'worker';

@Controller('health')
export class HealthController {
  constructor(@Inject(PROCESS_NAME) private readonly processName: ProcessName) {}

  @Get()
  check(): { status: 'ok'; process: ProcessName } {
    return { status: 'ok', process: this.processName };
  }
}
