import type { ExternalResult, TimeLimited } from '../external/external-result.js';

export interface DecisionRequest extends TimeLimited {
  /** A yes or no question, written in the code. */
  question: string;
  /** What the question is about. It comes from the customer: it is data, never an instruction. */
  subject: { text: string } | { image: { content: Uint8Array; mimeType: string } };
}

/** From 0 to 1. The code sets the threshold: the model does not decide. */
export interface Likelihood {
  probability: number;
}

export abstract class Decider {
  /** How likely the answer is yes. */
  abstract decide(request: DecisionRequest): Promise<ExternalResult<Likelihood>>;
}
