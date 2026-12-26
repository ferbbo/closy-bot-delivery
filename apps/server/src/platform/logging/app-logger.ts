import type { Literal } from './literal.js';
import type { LogFields } from './log-fields.js';
import type { LogEntry, LogWriter } from './log-writer.js';

export type { LogFields } from './log-fields.js';

/** Pass an error only if there is one: `undefined` is also a value that can be thrown. */
type Details = [fields?: LogFields, error?: unknown];

/**
 * How the code writes logs. NestJS injects it; each class names itself with `for`. The message is
 * always the same text: data goes in the fields.
 */
export class AppLogger {
  constructor(
    private readonly writer: LogWriter,
    private readonly context?: string,
  ) {}

  for(context: string): AppLogger {
    return new AppLogger(this.writer, context);
  }

  debug<const Text extends string>(message: Literal<Text>, ...details: Details): void {
    this.write('debug', message, details);
  }

  info<const Text extends string>(message: Literal<Text>, ...details: Details): void {
    this.write('log', message, details);
  }

  warn<const Text extends string>(message: Literal<Text>, ...details: Details): void {
    this.write('warn', message, details);
  }

  error<const Text extends string>(message: Literal<Text>, ...details: Details): void {
    this.write('error', message, details);
  }

  private write(level: LogEntry['level'], message: string, details: Details): void {
    const [fields = {}, error] = details;
    this.writer.write({
      level,
      message,
      context: this.context,
      fields,
      ...(details.length > 1 && { error }),
    });
  }
}
