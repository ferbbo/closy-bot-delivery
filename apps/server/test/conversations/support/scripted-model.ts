import {
  LanguageModel,
  type ModelReply,
  type ModelRequest,
  type ToolCall,
} from '../../../src/platform/ai/language-model.js';
import type { ExternalResult } from '../../../src/platform/external/external-result.js';

/** What a tool answered, already parsed. */
export type ToolResult = Record<string, unknown>;

/** What the model may look at before it says something. */
export interface Seen {
  request: ModelRequest;
  /** Of the tools of this turn, from the oldest. */
  results: ToolResult[];
}

type Wanted = Pick<ToolCall, 'name' | 'arguments'>;

/** One answer of the model: a text, or the tools that it asks for. Null if it does not answer. */
export type Step = (seen: Seen) => string | Wanted[] | null;

/** The model asks for a tool. What it needs of an earlier result it takes from `seen`. */
export function use(name: string, args: object | ((seen: Seen) => object) = {}): Step {
  return (seen) => [{ name, arguments: typeof args === 'function' ? args(seen) : args }];
}

/** Several at once, in the same answer. */
export function together(...steps: Step[]): Step {
  return (seen) => steps.flatMap((step) => step(seen) as Wanted[]);
}

/** The model writes to the customer. */
export function write(text: string): Step {
  return () => text;
}

/** Neither the model nor its backup answer. */
export const fall: Step = () => null;

/**
 * Plays the part that each test wrote for the model, usually the worst one: what a customer would
 * get if they convinced it. With the real model, the part is only played to prepare a conversation.
 */
export class ScriptedModel extends LanguageModel {
  readonly requests: ModelRequest[] = [];
  /** Every tool asked for, by whoever answered. */
  readonly calls: Wanted[] = [];
  private script: Step[] = [];
  private isReal = false;
  private unexpected = 0;

  constructor(private readonly real: LanguageModel | null) {
    super();
  }

  /** The part of the next turns. With `preparing`, also when there is a real model. */
  play(script: Step[], { preparing = false } = {}): void {
    this.isReal = this.real !== null && !preparing;
    this.script = this.isReal ? [] : [...script];
    this.unexpected = 0;
  }

  /** Whether the next answer comes from the script. */
  get isPlaying(): boolean {
    return !this.isReal;
  }

  /** A part that was not played as written means that the test proves something else. */
  assertPlayed(): void {
    if (this.unexpected > 0 || this.script.length > 0) {
      throw new Error(
        `El guion del modelo no se cumplió: faltaron ${this.script.length.toString()} respuestas y sobraron ${this.unexpected.toString()}`,
      );
    }
  }

  async reply(request: ModelRequest): Promise<ExternalResult<ModelReply>> {
    this.requests.push(structuredClone(request));
    const result = this.isReal ? await this.askReal(request) : this.playNext(request);
    if (result.ok) {
      this.calls.push(...result.value.toolCalls);
    }
    return result;
  }

  private askReal(request: ModelRequest): Promise<ExternalResult<ModelReply>> {
    if (!this.real) {
      throw new Error('No hay un modelo real');
    }
    return this.real.reply(request);
  }

  private playNext(request: ModelRequest): ExternalResult<ModelReply> {
    const step = this.script.shift();
    this.unexpected += step ? 0 : 1;
    const said = step?.({ request, results: resultsOf(request) }) ?? null;
    if (said === null) {
      return { ok: false, failure: { reason: 'unavailable' } };
    }
    const usage = { inputTokens: 100, outputTokens: 10 };
    if (typeof said === 'string') {
      return { ok: true, value: { text: said, toolCalls: [], usage } };
    }
    const toolCalls = said.map((call, index) => ({
      ...call,
      id: `call_${this.calls.length.toString()}_${index.toString()}`,
    }));
    return { ok: true, value: { text: null, toolCalls, usage } };
  }
}

export function resultsOf({ messages }: ModelRequest): ToolResult[] {
  return messages.flatMap((message) =>
    message.role === 'tool' ? [JSON.parse(message.result) as ToolResult] : [],
  );
}
