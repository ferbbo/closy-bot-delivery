import type { ExternalResult, TimeLimited } from '../external/external-result.js';

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Written by the model: whoever runs the tool validates them. */
  arguments: unknown;
}

export type ModelMessage =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string | null; toolCalls: ToolCall[] }
  | { role: 'tool'; toolCallId: string; result: string };

export interface ModelRequest extends TimeLimited {
  instructions: string;
  messages: ModelMessage[];
  tools: ToolDefinition[];
  maxOutputTokens: number;
}

export interface ModelReply {
  text: string | null;
  toolCalls: ToolCall[];
  usage: { inputTokens: number; outputTokens: number };
}

/** One call to the model of the agent. The loop of tools and the change to the backup go outside. */
export abstract class LanguageModel {
  abstract reply(request: ModelRequest): Promise<ExternalResult<ModelReply>>;
}
