import type { ToolCall, ToolDefinition } from '../../platform/ai/language-model.js';
import type { AgentTurn, TurnChanges, TurnEnding } from './agent.js';

export interface ToolOutcome {
  /** False if it did not do what was asked: the model reads why and goes on. */
  ok: boolean;
  /**
   * Compact JSON for the model, with only what the customer may see. Text of the customer inside
   * it is marked as data. Every figure and link of the answer comes from one of these (T-12).
   */
  content: string;
  /** Ends the turn: no more tools are run, and the model is not asked again. */
  ending: Exclude<TurnEnding, { kind: 'reply' }> | null;
}

/** The tools of one turn. They read from the database each time, and write nothing (D-14). */
export interface ToolSession {
  /** The cart as the turn found it, as JSON, for the model to start from. Also a tool result. */
  readonly cart: string;

  /** One at a time and in the order the model asked: each one sees what the previous left. */
  run(call: ToolCall): Promise<ToolOutcome>;

  /** What there is to apply so far. */
  readonly changes: TurnChanges;

  /**
   * The summary that the customer has to read, as the code wrote it (F-04). The answer carries it
   * complete and without changes, or they could confirm something they never saw. Null if there is
   * none, or if the cart changed after it.
   */
  readonly summary: string | null;
}

export abstract class AgentTools {
  /** The same in every turn and in the same order, for the cache of the provider. */
  abstract readonly definitions: readonly ToolDefinition[];

  /** Loads the cart. The restaurant and the customer of every query are the ones of the turn. */
  abstract open(turn: AgentTurn): Promise<ToolSession>;
}
