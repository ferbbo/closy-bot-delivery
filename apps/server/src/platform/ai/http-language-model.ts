import { z } from 'zod';

import type { ExternalResult } from '../external/external-result.js';
import { postJson } from './json-api.js';
import {
  LanguageModel,
  type ModelMessage,
  type ModelReply,
  type ModelRequest,
  type ToolCall,
} from './language-model.js';

/** What a model that reasons may write before its answer. It counts as output (D-120). */
const REASONING_TOKENS = 700;

/** Low: it has to choose a tool and write two sentences. */
const TEMPERATURE = 0.3;

const answerSchema = z.object({
  choices: z.tuple(
    [
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1),
                function: z.object({ name: z.string(), arguments: z.string().nullish() }),
              }),
            )
            .nullish(),
        }),
      }),
    ],
    z.unknown(),
  ),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }),
});

export interface HttpLanguageModelOptions {
  url: string;
  apiKey: string;
  model: string;
  /** What only this provider understands. */
  extra?: object;
}

/**
 * The chat completions of OpenAI, that Groq and OpenRouter offer with the same body.
 * https://console.groq.com/docs/api-reference#chat-create
 * https://openrouter.ai/docs/api/reference/overview
 */
export class HttpLanguageModel extends LanguageModel {
  constructor(private readonly options: HttpLanguageModelOptions) {
    super();
  }

  async reply({
    instructions,
    messages,
    tools,
    maxOutputTokens,
    timeoutMs,
  }: ModelRequest): Promise<ExternalResult<ModelReply>> {
    const { url, apiKey, model, extra } = this.options;
    // The others refuse these fields.
    const reasons = model.includes('gpt-oss');
    const body = {
      model,
      messages: [{ role: 'system', content: instructions }, ...messages.map(toWire)],
      ...(tools.length > 0 && {
        tools: tools.map((tool) => ({ type: 'function', function: tool })),
      }),
      temperature: TEMPERATURE,
      max_completion_tokens: maxOutputTokens + (reasons ? REASONING_TOKENS : 0),
      ...(reasons && { reasoning_effort: 'low', include_reasoning: false }),
      ...extra,
    };
    const result = await postJson({ url, apiKey, body, timeoutMs }, answerSchema);
    if (!result.ok) {
      return result;
    }
    const { choices, usage } = result.value;
    const [{ message, finish_reason: finishReason }] = choices;
    const content = clean(message.content ?? '').trim();
    const text = finishReason === 'length' ? wholeSentencesOf(content) : content;
    const toolCalls = (message.tool_calls ?? []).map(
      ({ id, function: { name, arguments: args } }): ToolCall => ({
        id,
        name,
        arguments: readArguments(args ?? ''),
      }),
    );
    if (text === '' && toolCalls.length === 0) {
      return { ok: false, failure: { reason: 'invalid_response' } };
    }
    return {
      ok: true,
      value: {
        text: text === '' ? null : text,
        toolCalls,
        usage: { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens },
      },
    };
  }
}

function toWire(message: ModelMessage): object {
  switch (message.role) {
    case 'user':
      return { role: 'user', content: message.text };
    case 'assistant':
      return {
        role: 'assistant',
        content: message.text,
        ...(message.toolCalls.length > 0 && {
          tool_calls: message.toolCalls.map(({ id, name, arguments: args }) => ({
            id,
            type: 'function',
            // Providers refuse what is not an object. The model already reads that it was wrong.
            function: { name, arguments: JSON.stringify(isObject(args) ? args : {}) },
          })),
        }),
      };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.result };
  }
}

/** What cannot be read goes as it came: whoever runs the tool tells the model. */
function readArguments(written: string): unknown {
  if (written.trim() === '') {
    return {};
  }
  try {
    return JSON.parse(written, (_key, value: unknown) =>
      typeof value === 'string' ? clean(value) : value,
    );
  } catch {
    return written;
  }
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Postgres does not store that character. */
function clean(text: string): string {
  return text.replaceAll('\u0000', '');
}

/** An answer that ran out of tokens loses its last sentence, not half of a price. */
function wholeSentencesOf(text: string): string {
  const whole = /^[^]*(?:[.!?…](?=\s)|(?=\n))/.exec(text)?.[0].trim() ?? '';
  // The number of the next item of a list also ends in a period.
  return whole.replace(/(?:^|\n)\s*\*?\d{1,2}\.$/, '');
}
