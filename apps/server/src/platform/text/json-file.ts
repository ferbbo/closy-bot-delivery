import { z } from 'zod';

/** Control characters, halves of an emoji and the mark that replaces a letter that was lost. */
const UNREADABLE = /[\p{Cc}\p{Cs}\uFFFD]/u;

/** One line that a person wrote in a file. */
export const readableText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .refine((value) => !UNREADABLE.test(value), {
      error: 'tiene signos ilegibles o saltos de línea',
    });

export type JsonFileResult<File> = { ok: true; file: File } | { ok: false; problems: string[] };

/** A file that a person writes for one of the commands. It says every problem, with its place. */
export function parseJsonFile<File>(
  content: Uint8Array,
  schema: z.ZodType<File>,
): JsonFileResult<File> {
  let text: string;
  try {
    // It also drops the invisible mark that some Windows editors write at the start.
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return { ok: false, problems: ['El archivo no está en UTF-8: guárdalo con esa codificación'] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text, keepWrittenDecimals);
  } catch {
    return { ok: false, problems: ['El archivo no es un JSON válido'] };
  }
  const result = schema.safeParse(json, { error: z.locales.es().localeError });
  if (result.success) {
    return { ok: true, file: result.data };
  }
  return {
    ok: false,
    problems: result.error.issues.map(({ path, message }) => `${placeOf(path)}: ${message}`),
  };
}

/**
 * JSON reads `22.000` as 22 and `500.000` as 500, and whoever writes a menu in pesos may well write
 * it like that. No number of these files has decimals, so those stay as text and the schema rejects
 * them in their place.
 */
function keepWrittenDecimals(_key: string, value: unknown, context?: { source?: string }): unknown {
  const written = context?.source;
  return typeof value === 'number' && written !== undefined && !/^-?\d+$/.test(written)
    ? written
    : value;
}

function placeOf(path: PropertyKey[]): string {
  const place = path
    .map((step) => (typeof step === 'number' ? `[${step.toString()}]` : `.${String(step)}`))
    .join('');
  return place.replace(/^\./, '') || 'archivo';
}
