import type { Clock } from './clock.js';

/**
 * When something that makes several calls has to end. Each call has its own limit, but together they
 * may add up to more than the whole has, so each one gets what is left (D-13).
 */
export class Deadline {
  private readonly at: number;

  constructor(
    private readonly clock: Clock,
    limitMs: number,
  ) {
    this.at = clock.now().getTime() + limitMs;
  }

  /** What a call may take: its limit, or what is left if it is less. Zero once the time passed. */
  remainingMs(limitMs: number): number {
    return Math.min(limitMs, Math.max(0, this.at - this.clock.now().getTime()));
  }
}
