import { ConsoleLogger, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { parseAppConfig } from '../config/app-config.js';
import { SHUTDOWN_LIMIT_MS } from '../config/limits.js';
import { DatabaseModule } from '../database/database.module.js';
import { enabledLogLevels } from './log-levels.js';
import type { ProcessName } from './process-name.js';

const STOP_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

/**
 * Starts one of the two processes of the image. On a stop signal, NestJS runs the shutdown hooks
 * of every module and stops accepting requests; work that outlives the limit is cut off.
 */
export async function runProcess(
  name: ProcessName,
  rootModule: Type,
  { shutdownLimitMs = SHUTDOWN_LIMIT_MS }: { shutdownLimitMs?: number } = {},
): Promise<void> {
  const result = parseAppConfig(process.env);
  if (!result.ok) {
    console.error(`Configuración inválida, ${name} no arranca:\n${result.problems.join('\n')}`);
    process.exitCode = 1;
    return;
  }
  const { NODE_ENV, PORT, LOG_LEVEL, DATABASE_URL } = result.config;
  const logger = new ConsoleLogger({
    json: NODE_ENV === 'production',
    logLevels: enabledLogLevels(LOG_LEVEL),
  });

  if (!DATABASE_URL) {
    logger.warn(`Falta DATABASE_URL: ${name} arranca, pero toda consulta fallará`);
  }

  const app = await NestFactory.create(
    { module: rootModule, imports: [DatabaseModule.forUrl(DATABASE_URL)] },
    { logger },
  );
  app.enableShutdownHooks([...STOP_SIGNALS], { useProcessExit: true });
  for (const signal of STOP_SIGNALS) {
    process.once(signal, () => {
      setTimeout(() => {
        logger.error(`El apagado de ${name} superó ${shutdownLimitMs.toString()} ms: se corta`);
        process.exit(1);
      }, shutdownLimitMs);
    });
  }

  await app.listen(PORT);
  logger.log(`${name} escucha en el puerto ${PORT.toString()}`);
}
