import type { AppConfig } from '../config/app-config.js';
import type { ExternalResult, TimeLimited } from '../external/external-result.js';
import { FakeCalls } from '../external/fake-calls.js';
import { callHttp, failureOfStatus } from '../external/http-call.js';
import type { AppLogger } from '../logging/app-logger.js';

export interface OpsNotice extends TimeLimited {
  /** Ours, with numbers. Never anything of a customer: it leaves the system. */
  text: string;
}

/** Where whoever operates the system finds out that something is wrong. Not the restaurant. */
export abstract class OpsChannel {
  abstract send(notice: OpsNotice): Promise<ExternalResult<void>>;
}

/**
 * An incoming webhook of Slack, whose format Discord and others also read.
 * https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
 */
export class WebhookOpsChannel extends OpsChannel {
  constructor(private readonly url: string) {
    super();
  }

  async send({ text, timeoutMs }: OpsNotice): Promise<ExternalResult<void>> {
    const result = await callHttp(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      timeoutMs,
    });
    if (!result.ok) {
      return result;
    }
    const { status } = result.value;
    return status >= 200 && status <= 299
      ? { ok: true, value: undefined }
      : { ok: false, failure: failureOfStatus(status) };
  }
}

export class FakeOpsChannel extends OpsChannel {
  readonly notices = new FakeCalls<OpsNotice, void>(() => undefined);

  send(notice: OpsNotice): Promise<ExternalResult<void>> {
    return this.notices.receive(notice);
  }
}

/** The webhook, or its fake version if it is missing. Not in production (D-30). */
export function connectOpsChannel(config: AppConfig, logger: AppLogger): OpsChannel {
  if (config.ALERTS_WEBHOOK_URL) {
    return new WebhookOpsChannel(config.ALERTS_WEBHOOK_URL);
  }
  logger.warn('Falta ALERTS_WEBHOOK_URL: los avisos de operación solo quedan en los registros');
  return new FakeOpsChannel();
}
