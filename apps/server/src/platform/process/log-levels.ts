import type { LogLevel } from '@nestjs/common';

import type { AppConfig } from '../config/app-config.js';

const LEVELS_BY_SEVERITY: LogLevel[] = ['debug', 'log', 'warn', 'error', 'fatal'];

export function enabledLogLevels(level: AppConfig['LOG_LEVEL']): LogLevel[] {
  return LEVELS_BY_SEVERITY.slice(LEVELS_BY_SEVERITY.indexOf(level === 'info' ? 'log' : level));
}
