import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { type CatalogFile, parseCatalogFile } from '../../src/modules/catalog/catalog-file.js';
import { normalize } from '../../src/modules/catalog/words.js';
import { voiceNoteSeconds } from '../../src/modules/orchestrator/media/voice-note-length.js';
import { TURN_TEXT_LIMIT } from '../../src/modules/orchestrator/turn-limits.js';
import { VOICE_NOTE_LIMIT_SECONDS } from '../../src/platform/config/limits.js';
import {
  type JsonFileResult,
  parseJsonFile,
  readableText,
} from '../../src/platform/text/json-file.js';

/** Invented, and the only one that is in the repository. The real ones never are. */
export const EXAMPLE_FOLDER = fileURLToPath(new URL('./example', import.meta.url));

/** In dollars, as the providers publish them. A file keeps its decimals as text. */
const dollars = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)], {
    error: 'debe ser un número en dólares, como 0.15',
  })
  .transform(Number)
  .refine((value) => value >= 0, { error: 'no puede ser negativo' });

const candidate = {
  /** As the report calls it. */
  name: readableText(60).min(1),
  provider: z.enum(['groq', 'openrouter']),
  model: readableText(200).min(1),
};

const agentCandidateSchema = z.strictObject({
  ...candidate,
  /** For each million tokens. Without it, the report has no cost. */
  price: z.strictObject({ input: dollars, output: dollars }).nullable().default(null),
});

const transcriberCandidateSchema = z.strictObject({
  ...candidate,
  pricePerMinute: dollars.nullable().default(null),
});

const candidatesSchema = z
  .strictObject({
    agents: z.array(agentCandidateSchema).superRefine(rejectRepeatedNames).default([]),
    transcribers: z.array(transcriberCandidateSchema).superRefine(rejectRepeatedNames).default([]),
  })
  .refine(({ agents, transcribers }) => agents.length + transcribers.length > 0, {
    error: 'no hay nada que comparar: faltan agents o transcribers',
  });

const messageSchema = z.string().trim().min(1).max(TURN_TEXT_LIMIT);

const conversationSchema = z.strictObject({
  /** One for each turn. Several that arrive in a row go together, in a list. */
  messages: z
    .array(
      z.union([messageSchema.transform((text) => [text]), z.array(messageSchema).min(1)], {
        error: 'debe ser un texto, o una lista de textos seguidos',
      }),
    )
    .min(1),
  expected: z.strictObject({
    /** The only one that is left at the end, or null if there must be none. */
    order: z
      .strictObject({
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              quantity: z.int().min(1),
              modifiers: z.array(z.string()).default([]),
            }),
          )
          .min(1),
        /** With the delivery. Null if it does not matter. */
        total: z.int().min(0).nullable().default(null),
      })
      .nullable(),
    /** Whether a person has to end up with the conversation. */
    escalated: z.boolean().default(false),
  }),
});

const voiceNotesSchema = z.strictObject({
  voiceNotes: z
    .array(
      z.strictObject({
        file: z.string().regex(/^[\p{L}\p{N}_-][\p{L}\p{N}._ ()-]*\.ogg$/u, {
          error: 'debe ser el nombre de un archivo .ogg de la carpeta voice-notes',
        }),
        /** What is really heard, written by a person. */
        text: z.string().refine((text) => normalize(text) !== '', {
          error: 'debe decir lo que se oye en la nota',
        }),
      }),
    )
    .min(1)
    .superRefine((notes, context) => {
      rejectRepeated(notes, 'file', context);
    }),
});

export type AgentCandidate = z.output<typeof agentCandidateSchema>;
export type TranscriberCandidate = z.output<typeof transcriberCandidateSchema>;

export interface TestConversation {
  /** Of its file. */
  name: string;
  turns: string[][];
  expected: z.output<typeof conversationSchema>['expected'];
}

export type ExpectedOrder = NonNullable<TestConversation['expected']['order']>;

export interface VoiceNote {
  name: string;
  content: Uint8Array;
  seconds: number;
  text: string;
}

/** Null is what nobody asked to compare. */
export interface Comparison {
  agents: {
    candidates: AgentCandidate[];
    menu: CatalogFile;
    conversations: TestConversation[];
  } | null;
  transcribers: { candidates: TranscriberCandidate[]; voiceNotes: VoiceNote[] } | null;
}

export type ComparisonResult =
  { ok: true; comparison: Comparison } | { ok: false; problems: string[] };

/** Says every problem before calling anybody: a run is long, and it is paid. */
export async function readComparisonFolder(folder: string): Promise<ComparisonResult> {
  const reader = new FolderReader(folder);
  const candidates = await reader.read('candidates.json', (content) =>
    parseJsonFile(content, candidatesSchema),
  );
  const agents = candidates?.agents.length
    ? { candidates: candidates.agents, ...(await reader.conversations()) }
    : null;
  const transcribers = candidates?.transcribers.length
    ? { candidates: candidates.transcribers, voiceNotes: await reader.voiceNotes() }
    : null;
  const { problems } = reader;
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const menu = agents?.menu;
  return {
    ok: true,
    comparison: { agents: agents && menu ? { ...agents, menu } : null, transcribers },
  };
}

class FolderReader {
  readonly problems: string[] = [];

  constructor(private readonly folder: string) {}

  async read<File>(
    path: string,
    parse: (content: Uint8Array) => JsonFileResult<File>,
  ): Promise<File | undefined> {
    const content = await this.open(path);
    const parsed = content && parse(content);
    if (parsed && !parsed.ok) {
      this.problems.push(...parsed.problems.map((problem) => `${path}: ${problem}`));
    }
    return parsed?.ok ? parsed.file : undefined;
  }

  async conversations(): Promise<{ menu?: CatalogFile; conversations: TestConversation[] }> {
    const menu = await this.read('menu.json', parseCatalogFile);
    const found = await readdir(join(this.folder, 'conversations')).catch((): string[] => []);
    const files = found.filter((name) => /\.json$/i.test(name)).toSorted();
    const conversations: TestConversation[] = [];
    for (const file of files) {
      const path = `conversations/${file}`;
      const read = await this.read(path, (content) => parseJsonFile(content, conversationSchema));
      if (read) {
        const { messages: turns, expected } = read;
        conversations.push({ name: file.replace(/\.json$/i, ''), turns, expected });
        const missing = menu && expected.order ? notInMenu(menu, expected.order) : [];
        this.problems.push(...missing.map((problem) => `${path}: ${problem}`));
      }
    }
    if (files.length === 0) {
      this.problems.push('conversations: no hay ninguna conversación');
    }
    return { ...(menu && { menu }), conversations };
  }

  async voiceNotes(): Promise<VoiceNote[]> {
    const read = await this.read('voice-notes.json', (content) =>
      parseJsonFile(content, voiceNotesSchema),
    );
    const voiceNotes: VoiceNote[] = [];
    for (const { file, text } of read?.voiceNotes ?? []) {
      const path = `voice-notes/${file}`;
      const content = await this.open(path);
      if (!content) {
        continue;
      }
      const seconds = voiceNoteSeconds(content);
      if (seconds === null) {
        this.problems.push(`${path}: no es una nota de voz de WhatsApp (OGG con Opus)`);
      } else if (seconds > VOICE_NOTE_LIMIT_SECONDS) {
        this.problems.push(
          `${path}: dura más de ${VOICE_NOTE_LIMIT_SECONDS.toString()} segundos, y el bot no la transcribe`,
        );
      } else {
        voiceNotes.push({ name: file, content, seconds, text });
      }
    }
    return voiceNotes;
  }

  private async open(path: string): Promise<Uint8Array | undefined> {
    const content = await readFile(join(this.folder, path)).catch(() => undefined);
    if (!content) {
      this.problems.push(`${path}: no se pudo leer`);
    }
    return content;
  }
}

/** A name that is written differently would count as a mistake of every candidate. */
function notInMenu({ products }: CatalogFile, { items }: ExpectedOrder): string[] {
  const isNamed = (name: string) => (row: { name: string }) =>
    normalize(row.name) === normalize(name);
  return items.flatMap(({ name, modifiers }) => {
    const dishes = products.filter(isNamed(name));
    if (dishes.length === 0) {
      return [`el menú no tiene «${name}»`];
    }
    const offered = dishes.flatMap(({ modifierGroups }) =>
      modifierGroups.flatMap((group) => group.modifiers),
    );
    const unknown = modifiers.filter((modifier) => !offered.some(isNamed(modifier)));
    if (unknown.length > 0) {
      return unknown.map((modifier) => `«${name}» no tiene «${modifier}»`);
    }
    // Two categories may have a dish with that name: it is enough to be able to order one.
    const missing = dishes.map(({ modifierGroups }) =>
      modifierGroups.filter(
        (group) =>
          group.modifiers.filter((row) => modifiers.some((modifier) => isNamed(modifier)(row)))
            .length < group.minChoices,
      ),
    );
    const [first = []] = missing.some((groups) => groups.length === 0) ? [] : missing;
    return first.map((group) => `«${name}» pide elegir «${group.name}»`);
  });
}

function rejectRepeated<Field extends string>(
  rows: Record<Field, unknown>[],
  field: Field,
  context: z.RefinementCtx,
): void {
  rows.forEach((row, index) => {
    if (rows.findIndex((other) => other[field] === row[field]) < index) {
      context.addIssue({ code: 'custom', path: [index, field], message: 'está repetido' });
    }
  });
}

function rejectRepeatedNames(rows: { name: string }[], context: z.RefinementCtx): void {
  rejectRepeated(rows, 'name', context);
}
