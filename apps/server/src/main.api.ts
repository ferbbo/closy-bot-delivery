import { ApiModule } from './api.module.js';
import { runProcess } from './platform/process/run-process.js';

await runProcess('api', ApiModule);
