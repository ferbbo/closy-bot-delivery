import { stripVTControlCharacters } from 'node:util';

import type { LogLevel } from '@nestjs/common';

import type { AppConfig } from '../config/app-config.js';
import type { Clock } from '../clock/clock.js';
import { enabledLogLevels } from '../process/log-levels.js';
import { describeError, type ErrorDescription } from './describe-error.js';
import { safeFields } from './log-fields.js';
import { createRedactor, HIDDEN, type Redact } from './redact.js';

export interface LogEntry {
  level: LogLevel;
  message: string;
  context?: string | undefined;
  fields?: object;
  /** Present, even if undefined, when something was thrown. */
  error?: unknown;
}

export interface LogWriterOptions {
  clock: Clock;
  level: AppConfig['LOG_LEVEL'];
  /** One JSON object per line, for production. Without it, text that is easy to read. */
  json: boolean;
  /** Values that must never appear, such as the keys of the configuration. */
  secrets: readonly string[];
  write?: (line: string) => void;
}

const CONTEXT_NAME = /^\w{1,60}$/;

/** The names that log viewers understand. */
const LEVEL_NAMES: Record<LogLevel, string> = {
  verbose: 'debug',
  debug: 'debug',
  log: 'info',
  warn: 'warn',
  error: 'error',
  fatal: 'error',
};

/** The only place that writes logs, for the code and for the framework: here they are cleaned. */
export class LogWriter {
  private readonly levels: ReadonlySet<LogLevel>;
  private readonly redact: Redact;
  private readonly writeLine: (line: string) => void;

  constructor(private readonly options: LogWriterOptions) {
    this.levels = new Set(enabledLogLevels(options.level));
    this.redact = createRedactor(options.secrets);
    this.writeLine = options.write ?? ((line) => process.stdout.write(line));
  }

  write(entry: LogEntry): void {
    if (!this.levels.has(entry.level)) {
      return;
    }
    const time = this.options.clock.now().toISOString();
    const level = LEVEL_NAMES[entry.level];
    const context =
      entry.context === undefined || isContextName(entry.context) ? entry.context : HIDDEN;
    const message = this.cleanText(entry.message);
    const fields = safeFields(entry.fields ?? {}, this.redact);
    const error = 'error' in entry ? describeError(entry.error, this.redact) : undefined;

    this.writeLine(
      this.options.json
        ? `${JSON.stringify({ time, level, context, message, ...fields, error })}\n`
        : `${[
            time,
            level.toUpperCase(),
            ...(context === undefined ? [] : [`[${context}]`]),
            message,
            ...Object.entries(fields).map(([name, value]) => `${name}=${value.toString()}`),
            ...(error === undefined ? [] : [errorAsText(error)]),
          ].join(' ')}\n`,
    );
  }

  private cleanText(text: string): string {
    return this.redact(stripVTControlCharacters(text).replace(/\p{Cc}+/gu, ' '));
  }
}

/** The name of a class or a process. */
export function isContextName(text: string): boolean {
  return CONTEXT_NAME.test(text);
}

function errorAsText({ name, code, message, stack = [], cause }: ErrorDescription): string {
  const summary = [name, code, message].filter((part) => part !== undefined).join(' ');
  const lines = [summary, ...stack.map((frame) => `    ${frame}`)];
  return cause === undefined
    ? lines.join('\n')
    : [...lines, `  causa: ${errorAsText(cause)}`].join('\n');
}
