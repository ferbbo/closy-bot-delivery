import type { ExternalResult } from '../external/external-result.js';
import { FakeCalls } from '../external/fake-calls.js';
import { Decider, type DecisionRequest, type Likelihood } from './decider.js';
import { InjectionGuard, type InjectionRequest } from './injection-guard.js';
import { LanguageModel, type ModelReply, type ModelRequest } from './language-model.js';
import { Transcriber, type TranscriptionRequest } from './transcriber.js';

export class FakeLanguageModel extends LanguageModel {
  readonly replies = new FakeCalls<ModelRequest, ModelReply>(() => ({
    text: 'Respuesta de prueba',
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
  }));

  reply(request: ModelRequest): Promise<ExternalResult<ModelReply>> {
    return this.replies.receive(request);
  }
}

export class FakeTranscriber extends Transcriber {
  readonly transcriptions = new FakeCalls<TranscriptionRequest, { text: string }>(() => ({
    text: 'Transcripción de prueba',
  }));

  transcribe(request: TranscriptionRequest): Promise<ExternalResult<{ text: string }>> {
    return this.transcriptions.receive(request);
  }
}

export class FakeDecider extends Decider {
  readonly decisions = new FakeCalls<DecisionRequest, Likelihood>(() => ({ probability: 0 }));

  decide(request: DecisionRequest): Promise<ExternalResult<Likelihood>> {
    return this.decisions.receive(request);
  }
}

export class FakeInjectionGuard extends InjectionGuard {
  readonly assessments = new FakeCalls<InjectionRequest, Likelihood>(() => ({ probability: 0 }));

  assess(request: InjectionRequest): Promise<ExternalResult<Likelihood>> {
    return this.assessments.receive(request);
  }
}
