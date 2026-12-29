import type { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { SystemClock } from '../clock/clock.js';
import { parseAppConfig, secretsOf } from '../config/app-config.js';
import { SHUTDOWN_LIMIT_MS } from '../config/limits.js';
import { DatabaseModule } from '../database/database.module.js';
import { AppLogger } from '../logging/app-logger.js';
import { LogWriter } from '../logging/log-writer.js';
import { NestLogger } from '../logging/nest-logger.js';
import { PlatformModule } from '../platform.module.js';
import { Bucket } from '../storage/bucket.js';
import { configureHttp, HTTP_OPTIONS } from './http-app.js';
import type { ProcessName } from './process-name.js';
import { protectBrowser } from './security-headers.js';
import { serveWeb } from './web-files.js';

const STOP_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

/**
 * Starts one of the two processes of the image. On a stop signal, NestJS runs the shutdown hooks
 * of every module and stops accepting requests; work that outlives the limit is cut off.
 */
export async function runProcess(
  name: ProcessName,
  rootModule: Type,
  {
    shutdownLimitMs = SHUTDOWN_LIMIT_MS,
    webDirectory,
  }: {
    shutdownLimitMs?: number;
    /** Where the compiled web of the panel is, for the process that serves it. */
    webDirectory?: string;
  } = {},
): Promise<void> {
  const result = parseAppConfig(process.env);
  if (!result.ok) {
    console.error(`Configuración inválida, ${name} no arranca:\n${result.problems.join('\n')}`);
    process.exitCode = 1;
    return;
  }
  const { NODE_ENV, PORT, LOG_LEVEL, DATABASE_URL } = result.config;
  const clock = new SystemClock();
  const writer = new LogWriter({
    clock,
    level: LOG_LEVEL,
    json: NODE_ENV === 'production',
    secrets: secretsOf(result.config),
  });
  const appLogger = new AppLogger(writer);
  const logger = appLogger.for(name);

  // Node would print the whole error, with the data in its message.
  process.once('uncaughtException', (error) => {
    logger.error('Error sin atender: el proceso se cierra', {}, error);
    process.exit(1);
  });

  if (!DATABASE_URL) {
    logger.warn('Falta DATABASE_URL: el proceso arranca, pero toda consulta fallará');
  }

  const app = await NestFactory.create<NestExpressApplication>(
    {
      module: rootModule,
      imports: [
        PlatformModule.with({ config: result.config, clock, logger: appLogger }),
        DatabaseModule.forUrl(DATABASE_URL),
      ],
    },
    { ...HTTP_OPTIONS, logger: new NestLogger(writer) },
  );
  configureHttp(app);
  if (webDirectory !== undefined) {
    protectBrowser(app, {
      filesOrigin: app.get(Bucket).origin,
      isProduction: NODE_ENV === 'production',
    });
    if (!serveWeb(app, webDirectory)) {
      logger.warn('Falta la web del panel compilada: solo responden las rutas de la API');
    }
  }
  app.enableShutdownHooks([...STOP_SIGNALS], { useProcessExit: true });
  for (const signal of STOP_SIGNALS) {
    process.once(signal, () => {
      setTimeout(() => {
        logger.error('El apagado superó su límite: se corta', { duration_ms: shutdownLimitMs });
        process.exit(1);
      }, shutdownLimitMs);
    });
  }

  await app.listen(PORT);
  logger.info('Escucha por HTTP', { port: PORT });
}
