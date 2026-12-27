import { z } from 'zod';

import type { ExternalResult } from '../external/external-result.js';
import type { Likelihood } from './decider.js';
import { InjectionGuard, type InjectionRequest } from './injection-guard.js';
import { postJson } from './json-api.js';

/** It reads 512 tokens at once. In Spanish, this many characters are some 300. */
const SEGMENT_LENGTH = 1_000;

/** An order cut in two by a segment is still complete in the next one. */
const SEGMENT_OVERLAP = 200;

/** It answers with the number alone, such as «0.9984». */
const answerSchema = z.object({
  choices: z.tuple(
    [
      z.object({
        message: z.object({
          content: z
            .string()
            .trim()
            .regex(/^\d+(\.\d+)?(e-\d+)?$/i),
        }),
      }),
    ],
    z.unknown(),
  ),
});

/** Llama Prompt Guard in Groq. https://console.groq.com/docs/content-moderation */
export class HttpInjectionGuard extends InjectionGuard {
  constructor(private readonly options: { url: string; apiKey: string; model: string }) {
    super();
  }

  /** The most suspicious segment counts for the whole text. Without one of them, nobody knows. */
  async assess({ text, timeoutMs }: InjectionRequest): Promise<ExternalResult<Likelihood>> {
    const { url, apiKey, model } = this.options;
    const results = await Promise.all(
      segmentsOf(text).map((content) =>
        postJson(
          { url, apiKey, body: { model, messages: [{ role: 'user', content }] }, timeoutMs },
          answerSchema,
        ),
      ),
    );
    let probability = 0;
    for (const result of results) {
      if (!result.ok) {
        return result;
      }
      probability = Math.max(probability, Number(result.value.choices[0].message.content));
    }
    return probability <= 1
      ? { ok: true, value: { probability } }
      : { ok: false, failure: { reason: 'invalid_response' } };
  }
}

function segmentsOf(text: string): string[] {
  const segments = [text.slice(0, SEGMENT_LENGTH)];
  const step = SEGMENT_LENGTH - SEGMENT_OVERLAP;
  for (let start = step; start + SEGMENT_OVERLAP < text.length; start += step) {
    segments.push(text.slice(start, start + SEGMENT_LENGTH));
  }
  return segments;
}
