import { Agent, type AgentOutcome, type AgentTurn, NO_CHANGES } from './agent.js';

type Finished = Extract<AgentOutcome, { outcome: 'finished' }>;

/** Always the same answer, unless the test prepares another one. */
export class FakeAgent extends Agent {
  /** The turns received, in order. */
  readonly turns: AgentTurn[] = [];
  private readonly prepared: AgentOutcome[] = [];
  private work: ((turn: AgentTurn) => Promise<void>) | undefined;

  /** What it does not say is a reply that changes nothing. */
  finishNext(outcome: Partial<Omit<Finished, 'outcome'>> = {}): void {
    this.prepared.push({ ...usualAnswer(), ...outcome });
  }

  /** As when no model answers. */
  failNext(tokens = 0, outputTokens = 0): void {
    this.prepared.push({ outcome: 'failed', tokens, outputTokens });
  }

  /** What happens while the next turn runs: another message, a lost lease or an error. */
  duringNext(work: (turn: AgentTurn) => Promise<void>): void {
    this.work = work;
  }

  async respond(turn: AgentTurn): Promise<AgentOutcome> {
    this.turns.push(turn);
    const work = this.work;
    this.work = undefined;
    await work?.(turn);
    // What was prepared was for this turn, also if it arrives too late to give it.
    const outcome = this.prepared.shift() ?? usualAnswer();
    return turn.deadline.remainingMs(1) === 0
      ? { outcome: 'failed', tokens: 0, outputTokens: 0 }
      : outcome;
  }
}

function usualAnswer(): Finished {
  return {
    outcome: 'finished',
    ending: { kind: 'reply', text: 'Respuesta de prueba' },
    changes: NO_CHANGES,
    stalled: false,
    tokens: 0,
    outputTokens: 0,
  };
}
