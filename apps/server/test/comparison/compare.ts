import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { it } from '@jest/globals';

import { CallTally } from '../../src/platform/ai/call-tally.js';
import { connectModels } from '../../src/platform/ai/model-connection.js';
import { SystemClock } from '../../src/platform/clock/clock.js';
import { realModelsConfig } from '../conversations/support/models.js';
import { recordingLogger } from '../support/recording-logger.js';
import { connectRealAgent, connectRealTranscriber } from './real-candidates.js';
import { runComparison } from './run-comparison.js';

/** `pnpm models:compare`. It uses the network and it is paid: a person runs it, never the CI. */

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** Git ignores it: what real customers wrote is only there. */
const PRIVATE_FOLDER = resolve(ROOT, 'datos-privados/comparativa');
const LONGEST_RUN_MS = 24 * 60 * 60 * 1_000;

it(
  'compares the candidates',
  async () => {
    const config = realModelsConfig();
    const clock = new SystemClock();
    // What matters of its warnings is in the failures of each candidate.
    const { logger } = recordingLogger();
    const { decider, injectionGuard } = connectModels(config, logger, new CallTally(clock));
    const print = (text: string) => process.stdout.write(`${text}\n`);

    const { summary, path } = await runComparison({
      folder: resolve(ROOT, process.env.COMPARISON_DIR ?? PRIVATE_FOLDER),
      resultsFolder: resolve(PRIVATE_FOLDER, 'resultados'),
      now: clock.now(),
      services: {
        connectAgent: (candidate) => connectRealAgent(candidate, config),
        connectTranscriber: (candidate) => connectRealTranscriber(candidate, config),
        ...{ decider, injectionGuard },
      },
      report: print,
    });

    print(`\n${summary}\n\nLas conversaciones completas quedaron en ${path}\n`);
  },
  LONGEST_RUN_MS,
);
