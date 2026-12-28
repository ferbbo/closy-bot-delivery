import { fileURLToPath } from 'node:url';

import { ApiModule } from './api.module.js';
import { runProcess } from './platform/process/run-process.js';

await runProcess('api', ApiModule, {
  // The image keeps the folders of the repository: the server next to the panel.
  webDirectory: fileURLToPath(new URL('../../panel/dist', import.meta.url)),
});
