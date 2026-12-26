import type { ExternalFailure, ExternalResult, TimeLimited } from './external-result.js';

/** The common part of the fake services: what they received and what they will answer. */
export class FakeCalls<Request extends TimeLimited, Value> {
  /** Copies of the requests received, in order. */
  readonly requests: Request[] = [];
  private readonly prepared: ExternalResult<Value>[] = [];

  /** The usual answer is the one given when nothing is prepared. */
  constructor(private readonly usualAnswer: (request: Request) => Value) {}

  answerNext(...values: Value[]): void {
    this.prepared.push(...values.map((value) => ({ ok: true as const, value })));
  }

  failNext(...failures: ExternalFailure[]): void {
    this.prepared.push(...failures.map((failure) => ({ ok: false as const, failure })));
  }

  receive(request: Request): Promise<ExternalResult<Value>> {
    if (request.timeoutMs <= 0) {
      return Promise.resolve({ ok: false, failure: { reason: 'timeout' } });
    }
    this.requests.push(structuredClone(request));
    return Promise.resolve(this.prepared.shift() ?? { ok: true, value: this.usualAnswer(request) });
  }
}
