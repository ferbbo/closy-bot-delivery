import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import {
  FakeDecider,
  FakeInjectionGuard,
  FakeLanguageModel,
  FakeTranscriber,
} from '../../src/platform/ai/fake-ai.js';
import { fakeVoiceNote } from '../../src/platform/whatsapp/fake-voice-note.js';
import { EXAMPLE_FOLDER } from './comparison-folder.js';
import { runComparison } from './run-comparison.js';

const NOW = new Date('2026-12-29T03:04:05Z');

describe('runComparison', () => {
  let folder: string;
  let resultsFolder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'comparison-'));
    resultsFolder = join(folder, 'privada', 'resultados');
    await cp(EXAMPLE_FOLDER, folder, { recursive: true });
    await rm(join(folder, 'conversations'), { recursive: true });
    const conversation = { messages: ['Hola, soy la del 301'], expected: { order: null } };
    await mkdir(join(folder, 'conversations'));
    await writeFile(join(folder, 'conversations', 'saludo.json'), JSON.stringify(conversation));
    await mkdir(join(folder, 'voice-notes'));
    await writeFile(join(folder, 'voice-notes', 'a.ogg'), fakeVoiceNote({ seconds: 3 }));
    await writeFile(
      join(folder, 'voice-notes.json'),
      JSON.stringify({ voiceNotes: [{ file: 'a.ogg', text: 'Transcripción de prueba' }] }),
    );
  });

  afterEach(async () => {
    await rm(folder, { recursive: true });
  });

  const candidates = (content: object) =>
    writeFile(join(folder, 'candidates.json'), JSON.stringify(content));
  const run = (connectAgent = () => new FakeLanguageModel()) =>
    runComparison({
      ...{ folder, resultsFolder, now: NOW },
      services: {
        connectAgent,
        connectTranscriber: () => new FakeTranscriber(),
        decider: new FakeDecider(),
        injectionGuard: new FakeInjectionGuard(),
      },
      report: () => undefined,
    });

  it('compares both kinds, prints the figures and keeps the chats for its owner', async () => {
    await candidates({
      agents: [{ name: 'Uno', provider: 'groq', model: 'uno' }],
      transcribers: [{ name: 'Oído', provider: 'groq', model: 'oido' }],
    });

    const { summary, path } = await run();

    expect(path).toBe(join(resultsFolder, '2026-12-29T03-04-05.md'));
    const saved = await readFile(path, 'utf8');
    expect(saved).toContain(summary);
    expect(saved).toContain('Hola, soy la del 301');
    expect(summary).toContain('| Uno | 1 de 1 |');
    expect(summary).toContain('| Oído | 0,0 % | 1 de 1 |');
    expect(summary).not.toContain('301');
    expect((await stat(path)).mode & 0o077).toBe(0);
  });

  it('keeps the candidates that finished if the run stops later', async () => {
    await candidates({
      agents: ['Uno', 'Dos'].map((name) => ({ name, provider: 'groq', model: name })),
    });
    let connected = 0;

    await expect(
      run(() => {
        connected += 1;
        if (connected === 2) {
          throw new Error('Se cortó');
        }
        return new FakeLanguageModel();
      }),
    ).rejects.toThrow('Se cortó');

    const [file = ''] = await readdir(resultsFolder);
    const saved = await readFile(join(resultsFolder, file), 'utf8');
    expect(saved).toContain('| Uno | 1 de 1 |');
  });

  it('calls nobody if something of the folder is wrong', async () => {
    await candidates({ agents: [{ name: 'Uno', provider: 'groq' }] });
    let connected = 0;

    await expect(
      run(() => {
        connected += 1;
        return new FakeLanguageModel();
      }),
    ).rejects.toThrow('agents[0].model');

    expect(connected).toBe(0);
  });
});
