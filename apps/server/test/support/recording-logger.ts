import { FakeClock } from '../../src/platform/clock/fake-clock.js';
import { AppLogger } from '../../src/platform/logging/app-logger.js';
import { LogWriter } from '../../src/platform/logging/log-writer.js';

export interface LogRecord extends Record<string, unknown> {
  level: string;
  message: string;
}

/** A logger whose records the test can read, as they would be written in production. */
export function recordingLogger(): { logger: AppLogger; records: LogRecord[] } {
  const records: LogRecord[] = [];
  const writer = new LogWriter({
    clock: new FakeClock('2026-12-28T00:30:00Z'),
    level: 'debug',
    json: true,
    secrets: [],
    write: (line) => records.push(JSON.parse(line) as LogRecord),
  });
  return { logger: new AppLogger(writer), records };
}
