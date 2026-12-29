import { Module } from '@nestjs/common';

import { Clock } from '../clock/clock.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { AppLogger } from '../logging/app-logger.js';
import { CallTally } from './call-tally.js';
import { Decider } from './decider.js';
import { InjectionGuard } from './injection-guard.js';
import { LanguageModel } from './language-model.js';
import { connectModels, type ModelConnection } from './model-connection.js';
import { connectTranscriber } from './transcriber-connection.js';
import { Transcriber } from './transcriber.js';

const MODELS = Symbol('MODELS');

/** What the turn asks of the providers of models. Only the worker needs it. */
@Module({
  providers: [
    { provide: CallTally, inject: [Clock], useFactory: (clock: Clock) => new CallTally(clock) },
    {
      provide: MODELS,
      inject: [APP_CONFIG, AppLogger, CallTally],
      useFactory: (config: AppConfig, logger: AppLogger, tally: CallTally) =>
        connectModels(config, logger.for('Models'), tally),
    },
    { provide: LanguageModel, inject: [MODELS], useFactory: ({ model }: ModelConnection) => model },
    { provide: Decider, inject: [MODELS], useFactory: ({ decider }: ModelConnection) => decider },
    {
      provide: InjectionGuard,
      inject: [MODELS],
      useFactory: ({ injectionGuard }: ModelConnection) => injectionGuard,
    },
    {
      provide: Transcriber,
      inject: [APP_CONFIG, AppLogger, CallTally],
      useFactory: (config: AppConfig, logger: AppLogger, tally: CallTally) =>
        connectTranscriber(config, logger.for('Transcriber'), tally),
    },
  ],
  exports: [LanguageModel, Decider, InjectionGuard, Transcriber, CallTally],
})
export class AiModule {}
