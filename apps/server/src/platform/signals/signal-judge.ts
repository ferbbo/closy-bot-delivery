import { type Readings, type Signal, SIGNAL_RULES } from './signals.js';

export interface Notice {
  signal: Signal;
  kind: 'started' | 'continues' | 'ended';
  value: number;
}

interface Problem {
  since: number;
  /** When a person was last told. */
  toldAt: number | null;
}

/** Decides when a reading deserves a notice: once, and again from time to time while it lasts. */
export class SignalJudge {
  private readonly problems = new Map<Signal, Problem>();

  /** A notice comes back in the next look until `delivered` says that it arrived. */
  judge(readings: Readings, now: Date): Notice[] {
    return Object.entries(readings).flatMap(([name, value]) => {
      const signal = name as Signal;
      const kind = this.kindOf(signal, value, now.getTime());
      return kind ? [{ signal, kind, value: value ?? 0 }] : [];
    });
  }

  delivered({ signal, kind }: Notice, now: Date): void {
    const problem = this.problems.get(signal);
    if (kind === 'ended') {
      this.problems.delete(signal);
    } else if (problem) {
      problem.toldAt = now.getTime();
    }
  }

  private kindOf(signal: Signal, value: number | null, now: number): Notice['kind'] | undefined {
    const { limit, sustainedMs, remindMs } = SIGNAL_RULES[signal];
    const problem = this.problems.get(signal);
    if (value === null || value <= limit) {
      if (problem && problem.toldAt !== null) {
        return 'ended';
      }
      this.problems.delete(signal);
      return undefined;
    }
    if (!problem) {
      this.problems.set(signal, { since: now, toldAt: null });
      return sustainedMs === 0 ? 'started' : undefined;
    }
    if (problem.toldAt === null) {
      return now - problem.since >= sustainedMs ? 'started' : undefined;
    }
    return now - problem.toldAt >= remindMs ? 'continues' : undefined;
  }
}
