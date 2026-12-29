import type { Clock } from '../clock/clock.js';
import type { ExternalResult } from '../external/external-result.js';
import { LanguageModel, type ModelReply, type ModelRequest } from './language-model.js';
import { Transcriber, type TranscriptionRequest } from './transcriber.js';

const WINDOW_MS = 5 * 60_000;

/** With fewer calls, a single failure would already be a trend. */
const FEWEST_CALLS = 10;

/**
 * How the calls to the model and to the transcriber went lately, each provider on its own: the
 * backup hides from the customer that the first one is failing. Of this process only.
 */
export class CallTally {
  private calls: { at: number; ok: boolean }[] = [];

  constructor(private readonly clock: Clock) {}

  record(ok: boolean): void {
    this.forgetOld();
    this.calls.push({ at: this.clock.now().getTime(), ok });
  }

  /** From 0 to 1. Null if there are too few to tell. */
  failedShare(): number | null {
    this.forgetOld();
    const { length } = this.calls;
    return length < FEWEST_CALLS ? null : this.calls.filter(({ ok }) => !ok).length / length;
  }

  private forgetOld(): void {
    const since = this.clock.now().getTime() - WINDOW_MS;
    this.calls = this.calls.filter(({ at }) => at > since);
  }
}

export class CountedLanguageModel extends LanguageModel {
  constructor(
    private readonly model: LanguageModel,
    private readonly tally: CallTally,
  ) {
    super();
  }

  async reply(request: ModelRequest): Promise<ExternalResult<ModelReply>> {
    const result = await this.model.reply(request);
    this.tally.record(result.ok);
    return result;
  }
}

export class CountedTranscriber extends Transcriber {
  constructor(
    private readonly transcriber: Transcriber,
    private readonly tally: CallTally,
  ) {
    super();
  }

  async transcribe(request: TranscriptionRequest): Promise<ExternalResult<{ text: string }>> {
    const result = await this.transcriber.transcribe(request);
    this.tally.record(result.ok);
    return result;
  }
}
