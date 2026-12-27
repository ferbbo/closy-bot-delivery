import type { ToolCall, ToolDefinition } from '../../platform/ai/language-model.js';
import { type AgentTurn, NO_CHANGES, type TurnChanges } from './agent.js';
import { AgentTools, type ToolOutcome, type ToolSession } from './agent-tools.js';
import { ORDERING_TOOLS, parseToolCall, TOOL_NAMES, toolParameters } from './tool-arguments.js';

/** What a tool answers and what it leaves prepared. What it does not say stays as it was. */
export interface FakeToolStep extends Partial<ToolOutcome> {
  changes?: Partial<TurnChanges>;
  summary?: string | null;
}

/**
 * It validates each call as the real ones do, but it does nothing: it answers what the test
 * prepares, or an empty success.
 */
export class FakeAgentTools extends AgentTools {
  /** What the model asked, in order, valid or not. */
  readonly calls: ToolCall[] = [];
  readonly turns: AgentTurn[] = [];
  readonly definitions: readonly ToolDefinition[] = TOOL_NAMES.map((name) => ({
    name,
    description: `Herramienta de prueba: ${name}`,
    parameters: toolParameters(name),
  }));

  private readonly prepared: FakeToolStep[] = [];

  /** For the next calls that are valid. */
  answerNext(...steps: FakeToolStep[]): void {
    this.prepared.push(...steps);
  }

  open(turn: AgentTurn): Promise<ToolSession> {
    this.turns.push(turn);
    return Promise.resolve(
      new FakeToolSession(turn, this.calls, () => this.prepared.shift() ?? {}),
    );
  }
}

class FakeToolSession implements ToolSession {
  readonly cart = JSON.stringify({ items: [], total: null });
  changes: TurnChanges = NO_CHANGES;
  summary: string | null = null;

  constructor(
    private readonly turn: AgentTurn,
    private readonly calls: ToolCall[],
    private readonly nextStep: () => FakeToolStep,
  ) {}

  run(call: ToolCall): Promise<ToolOutcome> {
    this.calls.push(structuredClone(call));
    const parsed = parseToolCall(call);
    if (!parsed.ok) {
      return Promise.resolve(
        refused(parsed.problem, 'fields' in parsed ? { fields: parsed.fields } : {}),
      );
    }
    if (ORDERING_TOOLS.has(parsed.call.name) && !this.turn.acceptsOrders) {
      return Promise.resolve(refused('restaurant_closed'));
    }
    const { changes, summary, ...outcome } = this.nextStep();
    this.changes = { ...this.changes, ...changes };
    this.summary = summary === undefined ? this.summary : summary;
    return Promise.resolve({
      ok: true,
      content: '{}',
      ending:
        parsed.call.name === 'pedir_humano'
          ? { kind: 'escalate', reason: parsed.call.arguments.reason }
          : null,
      ...outcome,
    });
  }
}

function refused(error: string, details: object = {}): ToolOutcome {
  return { ok: false, content: JSON.stringify({ error, ...details }), ending: null };
}
