import { z } from 'zod';

import type { ExternalResult } from '../external/external-result.js';
import { Decider, type DecisionRequest, type Likelihood } from './decider.js';
import { postJson } from './json-api.js';

/** A refusal, or any other type, is not an answer. */
const answerSchema = z.object({
  answers: z.object({
    answer: z.object({ type: z.literal('noul'), noul: z.number().min(0).max(1) }),
  }),
});

/**
 * The Decisions API of OpenRouter. A `noul` question is a yes or no one, and its answer is how
 * likely the yes is. https://openrouter.ai/docs/api/reference/decisions
 */
export class HttpDecider extends Decider {
  constructor(private readonly options: { url: string; apiKey: string; model: string }) {
    super();
  }

  async decide({
    question,
    subject,
    timeoutMs,
  }: DecisionRequest): Promise<ExternalResult<Likelihood>> {
    const { url, apiKey, model } = this.options;
    const body = {
      model,
      state: 'text' in subject ? subject.text : [toWire(subject.image)],
      questions: { answer: { type: 'noul', instructions: question } },
    };
    const result = await postJson({ url, apiKey, body, timeoutMs }, answerSchema);
    return result.ok
      ? { ok: true, value: { probability: result.value.answers.answer.noul } }
      : result;
  }
}

function toWire({ content, mimeType }: { content: Uint8Array; mimeType: string }): object {
  const data = Buffer.from(content).toString('base64');
  return { type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } };
}
