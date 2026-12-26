// A process whose shutdown never finishes, to prove that the time limit ends it.
import { Module } from '@nestjs/common';

import { runProcess } from '../../../dist/platform/process/run-process.js';

class StuckModule {
  onModuleDestroy() {
    return new Promise(() => {});
  }
}
Module({})(StuckModule);

await runProcess('api', StuckModule, { shutdownLimitMs: 300 });
