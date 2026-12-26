import { Controller, Get, Inject } from '@nestjs/common';

import { PROCESS_NAME, type ProcessName } from '../process/process-name.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(PROCESS_NAME) private readonly processName: ProcessName) {}

  @Get()
  check(): { status: 'ok'; process: ProcessName } {
    return { status: 'ok', process: this.processName };
  }
}
