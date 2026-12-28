import { setTimeout as sleep } from 'node:timers/promises';

import { Decider, type DecisionRequest, type Likelihood } from '../../src/platform/ai/decider.js';
import { FakeDecider, FakeInjectionGuard, FakeTranscriber } from '../../src/platform/ai/fake-ai.js';
import { InjectionGuard, type InjectionRequest } from '../../src/platform/ai/injection-guard.js';
import {
  LanguageModel,
  type ModelReply,
  type ModelRequest,
} from '../../src/platform/ai/language-model.js';
import { Transcriber, type TranscriptionRequest } from '../../src/platform/ai/transcriber.js';
import type { ExternalResult, TimeLimited } from '../../src/platform/external/external-result.js';
import { FakeWhatsAppClient } from '../../src/platform/whatsapp/fake-whatsapp-client.js';
import type {
  MediaFile,
  MediaRequest,
  TextMessage,
} from '../../src/platform/whatsapp/whatsapp-client.js';
import { resultsOf, type Step } from '../conversations/support/scripted-model.js';

/** Shortest and longest time of each call, in milliseconds. They are assumptions (D-173). */
export const CALL_TIMES = {
  model: [1_000, 3_000],
  injectionGuard: [100, 500],
  decider: [300, 1_000],
  transcriber: [500, 2_000],
  meta: [200, 1_000],
} as const;

/** Numbers from 0 to 1 that are the same in every run, so that two runs can be compared. */
export function repeatableRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The fake services, but each call takes time and respects its limit, as the real ones. */
export function slowServices(random: () => number, scriptFor: (said: string) => Step[]) {
  const late = async <T>(
    service: keyof typeof CALL_TIMES,
    { timeoutMs }: TimeLimited,
    answer: () => Promise<ExternalResult<T>>,
  ): Promise<ExternalResult<T>> => {
    const [shortest, longest] = CALL_TIMES[service];
    const duration = shortest + random() * (longest - shortest);
    await sleep(Math.max(0, Math.min(duration, timeoutMs)));
    return duration > timeoutMs ? { ok: false, failure: { reason: 'timeout' } } : answer();
  };

  class SlowModel extends LanguageModel {
    calls = 0;

    reply(request: ModelRequest): Promise<ExternalResult<ModelReply>> {
      this.calls += 1;
      return late('model', request, () => Promise.resolve(this.play(request)));
    }

    /** Many conversations at once: what it does depends only on what it reads. */
    private play(request: ModelRequest): ExternalResult<ModelReply> {
      const { messages } = request;
      const last = messages.findLastIndex(({ role }) => role === 'user');
      const said = messages[last];
      // What came after the customer wrote is what the model already did in this turn.
      const round = messages.slice(last).filter(({ role }) => role === 'assistant').length;
      const step = scriptFor(said?.role === 'user' ? said.text : '')[round];
      const wanted = step?.({ request, results: resultsOf(request) }) ?? null;
      if (wanted === null) {
        return { ok: false, failure: { reason: 'invalid_response' } };
      }
      const usage = { inputTokens: 3_000, outputTokens: 100 };
      return typeof wanted === 'string'
        ? { ok: true, value: { text: wanted, toolCalls: [], usage } }
        : {
            ok: true,
            value: {
              text: null,
              toolCalls: wanted.map((call, index) => ({
                ...call,
                id: `call_${round.toString()}_${index.toString()}`,
              })),
              usage,
            },
          };
    }
  }

  class SlowInjectionGuard extends InjectionGuard {
    private readonly fake = new FakeInjectionGuard();

    assess(request: InjectionRequest): Promise<ExternalResult<Likelihood>> {
      return late('injectionGuard', request, () => this.fake.assess(request));
    }
  }

  class SlowDecider extends Decider {
    private readonly fake = new FakeDecider();

    decide(request: DecisionRequest): Promise<ExternalResult<Likelihood>> {
      return late('decider', request, () => this.fake.decide(request));
    }
  }

  class SlowTranscriber extends Transcriber {
    readonly fake = new FakeTranscriber();

    transcribe(request: TranscriptionRequest): Promise<ExternalResult<{ text: string }>> {
      return late('transcriber', request, () => this.fake.transcribe(request));
    }
  }

  class SlowWhatsApp extends FakeWhatsAppClient {
    /** Who receives it, when Meta has accepted it. */
    onSent: (message: { to: string; text: string; messageId: string }) => void = () => undefined;

    override async sendText(message: TextMessage): Promise<ExternalResult<{ messageId: string }>> {
      const result = await late('meta', message, () => super.sendText(message));
      if (result.ok) {
        this.onSent({ to: message.to, text: message.text, messageId: result.value.messageId });
      }
      return result;
    }

    override downloadMedia(request: MediaRequest): Promise<ExternalResult<MediaFile>> {
      return late('meta', request, () => super.downloadMedia(request));
    }
  }

  return {
    model: new SlowModel(),
    injectionGuard: new SlowInjectionGuard(),
    decider: new SlowDecider(),
    transcriber: new SlowTranscriber(),
    whatsapp: new SlowWhatsApp(),
  };
}
