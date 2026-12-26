import { WorkerModule } from './worker.module.js';
import { runProcess } from './platform/process/run-process.js';

await runProcess('worker', WorkerModule);
