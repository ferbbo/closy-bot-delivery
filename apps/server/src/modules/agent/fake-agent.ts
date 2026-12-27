import { Agent, type AgentOutcome, type AgentTurn, type TurnChanges } from './agent.js';

type Finished = Extract<AgentOutcome, { outcome: 'finished' }>;

export const NO_CHANGES: TurnChanges = { cart: null, cancelledOrderId: null };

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
  failNext(tokens = 0): void {
    this.prepared.push({ outcome: 'failed', tokens });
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
    if (turn.deadline.remainingMs(1) === 0) {
      return { outcome: 'failed', tokens: 0 };
    }
    return this.prepared.shift() ?? usualAnswer();
  }
}

function usualAnswer(): Finished {
  return {
    outcome: 'finished',
    ending: { kind: 'reply', text: 'Respuesta de prueba' },
    changes: NO_CHANGES,
    stalled: false,
    tokens: 0,
  };
}
