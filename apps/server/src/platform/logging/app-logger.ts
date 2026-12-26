import type { LogFields } from './log-fields.js';
import type { LogEntry, LogWriter } from './log-writer.js';

export type { LogFields } from './log-fields.js';

/**
 * Only a message written in the code. `string` and templates with a variable become `never`,
 * because the variable may carry what the customer wrote: data goes in the fields. It works because
 * `{}` only fits a record without required keys, and a literal is a required key.
 */
// eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type
type Literal<Text extends string> = Record<never, never> extends Record<Text, 1> ? never : Text;

/** Pass an error only if there is one: `undefined` is also a value that can be thrown. */
type Details = [fields?: LogFields, error?: unknown];

/** How the code writes logs. NestJS injects it; each class names itself with `for`. */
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
