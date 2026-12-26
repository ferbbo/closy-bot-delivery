import type { LoggerService, LogLevel } from '@nestjs/common';

import type { LogWriter } from './log-writer.js';
import { HIDDEN } from './redact.js';

const CONTEXT_NAME = /^\w{1,60}$/;

/**
 * Receives what NestJS logs on its own. Its notices are written already cleaned; an error or an
 * object never shows its content, because it may include a request.
 */
export class NestLogger implements LoggerService {
  constructor(private readonly writer: LogWriter) {}

  log(message: unknown, ...params: unknown[]): void {
    this.write('log', message, params);
  }

  error(message: unknown, ...params: unknown[]): void {
    this.write('error', message, params);
  }

  warn(message: unknown, ...params: unknown[]): void {
    this.write('warn', message, params);
  }

  debug(message: unknown, ...params: unknown[]): void {
    this.write('debug', message, params);
  }

  verbose(message: unknown, ...params: unknown[]): void {
    this.write('verbose', message, params);
  }

  fatal(message: unknown, ...params: unknown[]): void {
    this.write('fatal', message, params);
  }

  /** NestJS sends its context last, after an optional stack whose first line is a message. */
  private write(level: LogLevel, message: unknown, params: unknown[]): void {
    const last = params.at(-1);
    const context = typeof last === 'string' && CONTEXT_NAME.test(last) ? last : undefined;
    if (message instanceof Error) {
      this.writer.write({ level, message: 'Error inesperado', context, error: message });
    } else {
      // An error that arrives as text may be a value that someone threw.
      const isNotice = typeof message === 'string' && level !== 'error' && level !== 'fatal';
      this.writer.write({ level, message: isNotice ? message : HIDDEN, context });
    }
  }
}
