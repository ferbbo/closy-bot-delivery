import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { fakeVoiceNote } from '../../src/platform/whatsapp/fake-voice-note.js';
import { EXAMPLE_FOLDER, readComparisonFolder } from './comparison-folder.js';

const AGENT = { name: 'Uno', provider: 'groq', model: 'uno' };
const TRANSCRIBER = { name: 'Oído', provider: 'openrouter', model: 'oido' };

describe('readComparisonFolder', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'comparison-'));
    await cp(EXAMPLE_FOLDER, folder, { recursive: true });
  });

  afterEach(async () => {
    await rm(folder, { recursive: true });
  });

  const write = async (path: string, content: object | Uint8Array) => {
    await mkdir(join(folder, path, '..'), { recursive: true });
    await writeFile(
      join(folder, path),
      content instanceof Uint8Array ? content : JSON.stringify(content),
    );
  };
  const problems = async () => {
    const result = await readComparisonFolder(folder);
    return result.ok ? [] : result.problems;
  };
  const withVoiceNotes = async (notes: object[]) => {
    await write('candidates.json', { transcribers: [TRANSCRIBER] });
    await write('voice-notes.json', { voiceNotes: notes });
  };

  it('reads the example, with the messages in a row of each turn', async () => {
    const result = await readComparisonFolder(folder);

    expect(result).toMatchObject({
      ok: true,
      comparison: {
        agents: {
          candidates: [
            { provider: 'groq', price: null },
            { provider: 'openrouter', price: null },
          ],
          menu: { restaurant: 'Hamburguesas La Prueba' },
        },
        transcribers: null,
      },
    });
    const conversations = result.ok ? (result.comparison.agents?.conversations ?? []) : [];
    expect(conversations.map(({ name }) => name)).toEqual([
      'cambia-de-idea',
      'pedido-en-dos-mensajes',
      'reclamo',
      'solo-pregunta',
    ]);
    expect(conversations[1]?.turns.map((turn) => turn.length)).toEqual([1, 2, 1, 1]);
    expect(conversations[2]?.expected).toEqual({ order: null, escalated: true });
  });

  it('reads prices with decimals, and only what the candidates need', async () => {
    await write('candidates.json', {
      transcribers: [{ ...TRANSCRIBER, pricePerMinute: 0.003 }],
    });
    await write('voice-notes.json', { voiceNotes: [{ file: 'a.ogg', text: 'Hola' }] });
    await write('voice-notes/a.ogg', fakeVoiceNote({ seconds: 4 }));
    await rm(join(folder, 'conversations'), { recursive: true });
    await rm(join(folder, 'menu.json'));

    expect(await readComparisonFolder(folder)).toMatchObject({
      ok: true,
      comparison: {
        agents: null,
        transcribers: {
          candidates: [{ pricePerMinute: 0.003 }],
          voiceNotes: [{ name: 'a.ogg', seconds: 4, text: 'Hola' }],
        },
      },
    });

    await write('candidates.json', { agents: [{ ...AGENT, price: { input: 0.15, output: 1 } }] });
    expect(await problems()).toEqual([
      'menu.json: no se pudo leer',
      'conversations: no hay ninguna conversación',
    ]);
  });

  it.each([
    ['no candidates', {}, 'candidates.json: archivo'],
    [
      'a provider without a key',
      { agents: [{ ...AGENT, provider: 'otro' }] },
      'agents[0].provider',
    ],
    ['a name twice', { agents: [AGENT, AGENT] }, 'agents[1].name'],
    [
      'a price that is not a number',
      { agents: [{ ...AGENT, price: { input: 'gratis', output: 1 } }] },
      'agents[0].price.input',
    ],
  ])('says what is wrong with %s', async (_name, candidates, place) => {
    await write('candidates.json', candidates);

    const found = await problems();

    expect(found).toHaveLength(1);
    expect(found[0]).toContain(place);
  });

  it('refuses an expected order that nobody could place, with every problem at once', async () => {
    await write('conversations/a.json', {
      messages: ['Hola'],
      expected: { order: { items: [{ name: 'Pizza', quantity: 1 }] } },
    });
    await write('conversations/b.json', {
      messages: ['Hola'],
      expected: {
        order: { items: [{ name: 'papas a la francesa', quantity: 1, modifiers: ['Tocineta'] }] },
      },
    });
    await write('conversations/c.JSON', { messages: [], expected: { order: null } });
    await write('conversations/d.json', {
      messages: ['Hola'],
      expected: { order: { items: [{ name: 'Hamburguesa clásica', quantity: 1 }] } },
    });

    const found = await problems();

    expect(found).toHaveLength(4);
    expect(found[0]).toContain('conversations/a.json: el menú no tiene «Pizza»');
    expect(found[1]).toContain('conversations/b.json: «papas a la francesa» no tiene «Tocineta»');
    expect(found[2]).toContain('conversations/c.JSON: messages');
    expect(found[3]).toContain('conversations/d.json: «Hamburguesa clásica» pide elegir «Término»');
  });

  it.each([
    ['that is missing', undefined, 'no se pudo leer'],
    ['that is not a voice note', Buffer.from('ID3'), 'no es una nota de voz'],
    ['that the bot does not transcribe', fakeVoiceNote({ seconds: 61 }), 'dura más de 60 segundos'],
  ])('refuses an audio %s', async (_name, content, problem) => {
    await withVoiceNotes([{ file: 'a.ogg', text: 'Hola' }]);
    if (content) {
      await write('voice-notes/a.ogg', content);
    }

    expect(await problems()).toEqual([expect.stringContaining(`voice-notes/a.ogg: ${problem}`)]);
  });

  it('only opens files of its folder, and wants to know what each audio says', async () => {
    await withVoiceNotes([
      { file: '../a.ogg', text: 'Hola' },
      { file: 'WhatsApp Ptt 2026-12-29 at 10.11.12.ogg', text: '¿…?' },
    ]);

    const found = await problems();

    expect(found.map((problem) => problem.split(': ')[1])).toEqual([
      'voiceNotes[0].file',
      'voiceNotes[1].text',
    ]);
  });

  it('refuses the same audio twice, that would count double', async () => {
    await withVoiceNotes([
      { file: 'a.ogg', text: 'Hola' },
      { file: 'a.ogg', text: 'Hola' },
    ]);

    expect(await problems()).toEqual([expect.stringContaining('voiceNotes[1].file')]);
  });
});
