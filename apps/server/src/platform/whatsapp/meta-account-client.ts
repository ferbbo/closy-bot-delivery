import { z } from 'zod';

import type { ExternalResult, TimeLimited } from '../external/external-result.js';
import { callHttp, type HttpRequest, readJson } from '../external/http-call.js';
import { failureOf } from './meta-errors.js';

/** The app of Meta that receives the webhooks, with the secret that signs them. */
interface AppCredentials extends TimeLimited {
  appId: string;
  appSecret: string;
}

interface AccountRequest extends TimeLimited {
  /** Meta called it WABA until 2026, and its API still does. */
  messagingAccountId: string;
  accessToken: string;
}

export interface TokenDetails {
  valid: boolean;
  permissions: string[];
  /** Null if it never expires. */
  expiresAt: Date | null;
}

export interface AccountNumber {
  /** The one that every webhook and every sending names. */
  id: string;
  /** What the customer reads. Empty if Meta does not say it. */
  name: string;
  /**
   * `only_on_app`: it is in use in the WhatsApp Business app, and was not connected with it.
   * Registering such a number is not for us: Meta says to skip it.
   */
  state: 'connected' | 'to_register' | 'only_on_app';
  /** Also when it is connected: the restaurant may answer from the phone (coexistence). */
  isOnBusinessApp: boolean;
}

const tokenSchema = z.object({
  data: z.object({
    is_valid: z.boolean(),
    scopes: z.array(z.string()).default([]),
    /** In seconds. Zero is never. */
    expires_at: z.number().int().min(0).default(0),
  }),
});
const webhooksSchema = z.object({
  data: z.array(
    z.object({
      object: z.string(),
      callback_url: z.string().optional(),
      active: z.boolean(),
      fields: z.array(z.object({ name: z.string() })).default([]),
    }),
  ),
});
const numbersSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      display_phone_number: z.string(),
      verified_name: z.string().default(''),
    }),
  ),
});
const numberStateSchema = z.object({
  status: z.string(),
  platform_type: z.string().nullish(),
  is_on_biz_app: z.boolean().nullish(),
});
const subscribedAppsSchema = z.object({
  data: z.array(z.object({ whatsapp_business_api_data: z.object({ id: z.string() }) })),
});
const doneSchema = z.object({ success: z.literal(true) });

/**
 * What connecting a restaurant asks of Meta. Only the command of a person uses it, never the api or
 * the worker. Its fake version is `FakeGraphApi`, over HTTP.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/overview
 */
export class MetaAccountClient {
  private readonly baseUrl: string;

  constructor({ apiUrl, apiVersion }: { apiUrl: string; apiVersion: string }) {
    this.baseUrl = `${apiUrl.replace(/\/+$/, '')}/${apiVersion}`;
  }

  /** Meta refuses it if the token is not of this app, or if the secret is not the one of the app. */
  async inspectToken({
    accessToken,
    timeoutMs,
    ...app
  }: AppCredentials & { accessToken: string }): Promise<ExternalResult<TokenDetails>> {
    const query = new URLSearchParams({ input_token: accessToken, access_token: tokenOf(app) });
    const result = await this.call(`debug_token?${query.toString()}`, tokenSchema, { timeoutMs });
    if (!result.ok) {
      return result;
    }
    const { is_valid: valid, scopes: permissions, expires_at: expiresAt } = result.value.data;
    return {
      ok: true,
      value: {
        valid,
        permissions,
        expiresAt: expiresAt === 0 ? null : new Date(expiresAt * 1_000),
      },
    };
  }

  /** The webhook that receives the messages of every restaurant of the app, or null. */
  async findWebhook({
    timeoutMs,
    ...app
  }: AppCredentials): Promise<ExternalResult<{ url: string } | null>> {
    const query = new URLSearchParams({ access_token: tokenOf(app) });
    const result = await this.call(
      `${encodeURIComponent(app.appId)}/subscriptions?${query.toString()}`,
      webhooksSchema,
      { timeoutMs },
    );
    if (!result.ok) {
      return result;
    }
    const webhook = result.value.data.find(
      ({ object, active, fields }) =>
        object === 'whatsapp_business_account' &&
        active &&
        fields.some(({ name }) => name === 'messages'),
    );
    return { ok: true, value: webhook ? { url: webhook.callback_url ?? '' } : null };
  }

  /** Null if the account does not have a number with these digits. */
  async findNumber({
    messagingAccountId,
    whatsappNumber,
    accessToken,
    timeoutMs,
  }: AccountRequest & { whatsappNumber: string }): Promise<ExternalResult<AccountNumber | null>> {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const startedAt = performance.now();
    const listed = await this.call(
      `${encodeURIComponent(messagingAccountId)}/phone_numbers?limit=100`,
      numbersSchema,
      { headers, timeoutMs },
    );
    if (!listed.ok) {
      return listed;
    }
    const number = listed.value.data.find(
      ({ display_phone_number: shown }) => shown.replace(/\D/g, '') === whatsappNumber,
    );
    if (!number) {
      return { ok: true, value: null };
    }
    const described = await this.call(
      `${encodeURIComponent(number.id)}?fields=status,platform_type,is_on_biz_app`,
      numberStateSchema,
      // Whole milliseconds: both calls share one limit.
      { headers, timeoutMs: Math.floor(timeoutMs - (performance.now() - startedAt)) },
    );
    if (!described.ok) {
      return described;
    }
    const { status, platform_type: platform, is_on_biz_app: onApp } = described.value;
    const isOnBusinessApp = onApp === true;
    return {
      ok: true,
      value: {
        id: number.id,
        name: number.verified_name,
        state: stateOf({ isConnected: status === 'CONNECTED', platform, isOnBusinessApp }),
        isOnBusinessApp,
      },
    };
  }

  /**
   * Without it the number neither sends nor receives. The PIN stays as its two-step verification; if
   * it had one, it must be the same. Meta accepts ten attempts in 72 hours.
   */
  async registerNumber({
    phoneNumberId,
    accessToken,
    pin,
    timeoutMs,
  }: TimeLimited & {
    phoneNumberId: string;
    accessToken: string;
    pin: string;
  }): Promise<ExternalResult<void>> {
    return this.command(`${encodeURIComponent(phoneNumberId)}/register`, {
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', pin }),
      timeoutMs,
    });
  }

  /** Whether the webhook of the app already receives what customers write to this account. */
  async isSubscribed({
    appId,
    messagingAccountId,
    accessToken,
    timeoutMs,
  }: AccountRequest & { appId: string }): Promise<ExternalResult<boolean>> {
    const result = await this.call(
      `${encodeURIComponent(messagingAccountId)}/subscribed_apps`,
      subscribedAppsSchema,
      { headers: { Authorization: `Bearer ${accessToken}` }, timeoutMs },
    );
    return result.ok
      ? {
          ok: true,
          value: result.value.data.some((app) => app.whatsapp_business_api_data.id === appId),
        }
      : result;
  }

  /** From here on, the webhook of the app receives what customers write to this account. */
  async subscribeApp({
    messagingAccountId,
    accessToken,
    timeoutMs,
  }: AccountRequest): Promise<ExternalResult<void>> {
    return this.command(`${encodeURIComponent(messagingAccountId)}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeoutMs,
    });
  }

  private async command(path: string, request: HttpRequest): Promise<ExternalResult<void>> {
    const result = await this.call(path, doneSchema, { ...request, method: 'POST' });
    return result.ok ? { ok: true, value: undefined } : result;
  }

  private async call<Value>(
    path: string,
    schema: z.ZodType<Value>,
    request: HttpRequest,
  ): Promise<ExternalResult<Value>> {
    const result = await callHttp(`${this.baseUrl}/${path}`, request);
    if (!result.ok) {
      return result;
    }
    const { status } = result.value;
    if (status < 200 || status > 299) {
      return { ok: false, failure: failureOf(result.value) };
    }
    const answer = schema.safeParse(readJson(result.value));
    return answer.success
      ? { ok: true, value: answer.data }
      : { ok: false, failure: { reason: 'invalid_response' } };
  }
}

/** How an app identifies itself. */
function tokenOf({ appId, appSecret }: { appId: string; appSecret: string }): string {
  return `${appId}|${appSecret}`;
}

function stateOf({
  isConnected,
  platform,
  isOnBusinessApp,
}: {
  isConnected: boolean;
  platform: string | null | undefined;
  isOnBusinessApp: boolean;
}): AccountNumber['state'] {
  if (isOnBusinessApp && !(isConnected && platform === 'CLOUD_API')) {
    return 'only_on_app';
  }
  return isConnected ? 'connected' : 'to_register';
}
