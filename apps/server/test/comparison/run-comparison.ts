import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Decider } from '../../src/platform/ai/decider.js';
import type { InjectionGuard } from '../../src/platform/ai/injection-guard.js';
import type { LanguageModel } from '../../src/platform/ai/language-model.js';
import type { Transcriber } from '../../src/platform/ai/transcriber.js';
import { compareAgents } from './compare-agents.js';
import { compareTranscribers } from './compare-transcribers.js';
import {
  type AgentCandidate,
  readComparisonFolder,
  type TranscriberCandidate,
} from './comparison-folder.js';
import { type ComparisonResults, describeDetails, describeSummary } from './comparison-report.js';

export interface ComparisonRun {
  folder: string;
  /** Private: the results carry what the customers wrote. */
  resultsFolder: string;
  now: Date;
  services: {
    connectAgent: (candidate: AgentCandidate) => LanguageModel;
    connectTranscriber: (candidate: TranscriberCandidate) => Transcriber;
    decider: Decider;
    injectionGuard: InjectionGuard;
  };
  /** For whoever waits. Never with what a customer said. */
  report: (line: string) => void;
}

/** Compares what the folder asks for, and writes the results as it goes. */
export async function runComparison({
  folder,
  resultsFolder,
  now,
  services: { connectAgent, connectTranscriber, decider, injectionGuard },
  report,
}: ComparisonRun): Promise<{ summary: string; path: string }> {
  const read = await readComparisonFolder(folder);
  if (!read.ok) {
    const problems = read.problems.map((problem) => `  - ${problem}`);
    throw new Error([`No se comparó nada. Corrige ${folder}:`, ...problems].join('\n'));
  }
  const { agents, transcribers } = read.comparison;
  const results: ComparisonResults = { agents: [], transcribers: [] };
  const path = join(resultsFolder, `${now.toISOString().slice(0, 19).replaceAll(':', '-')}.md`);
  await mkdir(resultsFolder, { recursive: true });
  const save = async () => {
    const parts = ['# Comparativa de modelos', describeSummary(results), describeDetails(results)];
    await writeFile(path, `${parts.join('\n\n')}\n`, { mode: 0o600 });
  };

  if (transcribers) {
    results.transcribers = await compareTranscribers(transcribers, connectTranscriber);
    await save();
    report('Transcriptores: listo');
  }
  if (agents) {
    await compareAgents(agents, {
      ...{ connect: connectAgent, decider, injectionGuard },
      onProgress: async (soFar) => {
        results.agents = [...soFar];
        await save();
        report(`${soFar.at(-1)?.candidate.name ?? ''}: listo`);
      },
    });
  }
  return { summary: describeSummary(results), path };
}
