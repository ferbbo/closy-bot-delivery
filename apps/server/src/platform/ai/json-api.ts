import { z } from 'zod';

import type { ExternalFailure, ExternalResult } from '../external/external-result.js';
import { callHttp, failureOfStatus, readJson } from '../external/http-call.js';

export interface JsonRequest {
  url: string;
  apiKey: string;
  body: object;
  timeoutMs: number;
}

const errorSchema = z.object({
  code: z.unknown().optional(),
  /** Groq adds it when the model wrote a call to a tool that nobody can read. */
  failed_generation: z.unknown().optional(),
});

/** OpenRouter also answers 200 when it fails later: the error is in the body or in the choice. */
const failedSchema = z.union([
  z.object({ error: errorSchema }).transform(({ error }) => error),
  z
    .object({ choices: z.tuple([z.object({ error: errorSchema })], z.unknown()) })
    .transform(({ choices }) => choices[0].error),
]);

/** Asks something of Groq or OpenRouter. What it answers still has to match the schema. */
export async function postJson<Schema extends z.ZodType>(
  { url, apiKey, body, timeoutMs }: JsonRequest,
  schema: Schema,
): Promise<ExternalResult<z.output<Schema>>> {
  const result = await callHttp(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs,
  });
  if (!result.ok) {
    return result;
  }
  const { status } = result.value;
  const answer = readJson(result.value);
  const failed = failedSchema.safeParse(answer);
  if (failed.success || status < 200 || status > 299) {
    return { ok: false, failure: failureOf(status, failed.data) };
  }
  const parsed = schema.safeParse(answer);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, failure: { reason: 'invalid_response' } };
}

function failureOf(status: number, error?: z.output<typeof errorSchema>): ExternalFailure {
  if (status === 400 && error?.failed_generation !== undefined) {
    // Of the model, not of what we asked: another try may go well.
    return { reason: 'invalid_response' };
  }
  if (status < 200 || status > 299) {
    return failureOfStatus(status);
  }
  return typeof error?.code === 'number' && error.code >= 400
    ? failureOfStatus(error.code)
    : { reason: 'unavailable' };
}
