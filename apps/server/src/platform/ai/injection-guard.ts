import type { ExternalResult, TimeLimited } from '../external/external-result.js';
import type { Likelihood } from './decider.js';

export interface InjectionRequest extends TimeLimited {
  text: string;
}

export abstract class InjectionGuard {
  /** How likely it is that the text tries to give orders to the model. */
  abstract assess(request: InjectionRequest): Promise<ExternalResult<Likelihood>>;
}
