import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import type { FakeMetaAccount } from '../../../test/support/meta/fake-meta-account.js';
import { FakeGraphApi, type GraphFailure } from '../../../test/support/meta/fake-graph-api.js';
import type { ExternalFailure, ExternalResult } from '../external/external-result.js';
import { MetaAccountClient } from './meta-account-client.js';

const TOKEN = 'fake-token';
const timeoutMs = 1_000;

describe('MetaAccountClient', () => {
  let graph: FakeGraphApi;
  let account: FakeMetaAccount;
  let client: MetaAccountClient;

  beforeEach(async () => {
    graph = new FakeGraphApi({ accessToken: TOKEN });
    account = graph.account;
    client = new MetaAccountClient({ apiUrl: `${await graph.start()}/`, apiVersion: 'v27.0' });
  });

  afterEach(async () => {
    await graph.stop();
  });

  const app = () => ({ appId: account.appId, appSecret: account.appSecret });
  const inspect = (accessToken = TOKEN) =>
    client.inspectToken({ ...app(), accessToken, timeoutMs });
  const find = (whatsappNumber = '573000000011') =>
    client.findNumber({
      messagingAccountId: account.messagingAccountId,
      whatsappNumber,
      accessToken: TOKEN,
      timeoutMs,
    });
  const register = (pin = '123456') =>
    client.registerNumber({ phoneNumberId: '1001', accessToken: TOKEN, pin, timeoutMs });
  const subscribe = () =>
    client.subscribeApp({
      messagingAccountId: account.messagingAccountId,
      accessToken: TOKEN,
      timeoutMs,
    });

  describe('the token', () => {
    it('says what it allows, and that it does not expire', async () => {
      expect(await inspect()).toEqual({
        ok: true,
        value: {
          valid: true,
          permissions: ['whatsapp_business_management', 'whatsapp_business_messaging'],
          expiresAt: null,
        },
      });
    });

    it('says when it expires', async () => {
      account.token.expires_at = 1_798_754_400;

      expect(await inspect()).toMatchObject({
        value: { expiresAt: new Date('2026-12-31T22:00:00Z') },
      });
    });

    it('is not valid if Meta does not know it', async () => {
      expect(await inspect('other')).toMatchObject({ ok: true, value: { valid: false } });
    });

    it('is refused if it is of another app, or if the secret is not the one of the app', async () => {
      expect(
        await client.inspectToken({ ...app(), appSecret: 'x', accessToken: TOKEN, timeoutMs }),
      ).toEqual({ ok: false, failure: { reason: 'rejected', code: '190' } });
      account.token.app_id = '3002';
      expect(await inspect()).toEqual({ ok: false, failure: { reason: 'rejected', code: '100' } });
    });
  });

  describe('the number', () => {
    it('is found by its digits, however Meta writes it', async () => {
      expect(await find()).toEqual({
        ok: true,
        value: {
          id: '1001',
          name: 'Restaurante de prueba',
          state: 'to_register',
          isOnBusinessApp: false,
        },
      });
    });

    it('is null if the messaging account does not have it', async () => {
      expect(await find('573000000099')).toEqual({ ok: true, value: null });
    });

    it.each([
      ['connected', { status: 'CONNECTED', platform_type: 'CLOUD_API', is_on_biz_app: false }],
      ['connected', { status: 'CONNECTED', platform_type: 'CLOUD_API', is_on_biz_app: true }],
      ['to_register', { status: 'DISCONNECTED', platform_type: 'CLOUD_API', is_on_biz_app: false }],
      ['only_on_app', { status: 'CONNECTED', platform_type: 'OTHER', is_on_biz_app: true }],
      ['only_on_app', { status: 'PENDING', platform_type: 'CLOUD_API', is_on_biz_app: true }],
    ])('is %s with %j', async (state, described) => {
      Object.assign(account.numbers[0] ?? {}, described);

      expect(await find()).toMatchObject({
        value: { state, isOnBusinessApp: described.is_on_biz_app },
      });
    });
  });

  describe('the webhook of the app', () => {
    const webhook = () => client.findWebhook({ ...app(), timeoutMs });

    it('is the address that receives the messages', async () => {
      expect(await webhook()).toEqual({
        ok: true,
        value: { url: 'https://closy.example.com/webhooks/whatsapp' },
      });
    });

    it.each([
      ['is not there', []],
      ['is of something else', [{ object: 'page' }]],
      ['is not active', [{ active: false }]],
      ['does not receive messages', [{ fields: [{ name: 'account_update', version: 'v27.0' }] }]],
    ])('is null if it %s', async (_name, changes) => {
      const [webhookOfApp] = account.webhooks;
      account.webhooks = changes.map((change) => ({ ...webhookOfApp, ...change }) as never);

      expect(await webhook()).toEqual({ ok: true, value: null });
    });
  });

  it('registers the number with its PIN', async () => {
    expect(await register()).toEqual({ ok: true, value: undefined });
    expect(account.pin).toBe('123456');
    expect(await find()).toMatchObject({ value: { state: 'connected' } });
  });

  it('gives the code of Meta if the PIN is not the one that the number had', async () => {
    account.pin = '654321';

    expect(await register()).toEqual({
      ok: false,
      failure: { reason: 'rejected', code: '133005' },
    });
  });

  it('subscribes the app to the messages of the account', async () => {
    expect(await subscribe()).toEqual({ ok: true, value: undefined });
    expect(account.subscribed).toBe(true);
    expect(graph.calls).toEqual(['POST /v27.0/2001/subscribed_apps']);
  });

  it('says whether this app, and not another one, receives the messages of the account', async () => {
    const isSubscribed = (appId = account.appId) =>
      client.isSubscribed({
        appId,
        messagingAccountId: account.messagingAccountId,
        accessToken: TOKEN,
        timeoutMs,
      });

    expect(await isSubscribed()).toEqual({ ok: true, value: false });
    await subscribe();
    expect(await isSubscribed()).toEqual({ ok: true, value: true });
    expect(await isSubscribed('3002')).toEqual({ ok: true, value: false });
  });

  it('finds a number of which Meta says less', async () => {
    Object.assign(account.numbers[0] ?? {}, { verified_name: undefined, is_on_biz_app: null });

    expect(await find()).toMatchObject({ value: { id: '1001', name: '', isOnBusinessApp: false } });
  });

  it('gives the code of too many registrations, also with a 429: trying again makes it worse', async () => {
    graph.failNext({ status: 429, code: 133016 });

    expect(await register()).toEqual({
      ok: false,
      failure: { reason: 'rejected', code: '133016' },
    });
  });

  const CALLS: [string, () => Promise<ExternalResult<unknown>>][] = [
    ['inspectToken', () => inspect()],
    ['findNumber', () => find()],
    ['findWebhook', () => client.findWebhook({ ...app(), timeoutMs })],
    ['registerNumber', () => register()],
    ['subscribeApp', () => subscribe()],
    [
      'isSubscribed',
      () =>
        client.isSubscribed({
          appId: account.appId,
          messagingAccountId: account.messagingAccountId,
          accessToken: TOKEN,
          timeoutMs,
        }),
    ],
  ];
  const FAILURES: [GraphFailure, ExternalFailure][] = [
    [{ status: 429, code: 4 }, { reason: 'rate_limited' }],
    [{ status: 500, code: null }, { reason: 'unavailable' }],
    [
      { status: 403, code: 10 },
      { reason: 'rejected', code: '10' },
    ],
    ['invalid_response', { reason: 'invalid_response' }],
  ];

  it.each(CALLS)('%s says why it failed, and never throws', async (_name, call) => {
    for (const [failure, expected] of FAILURES) {
      graph.failNext(failure);
      expect(await call()).toEqual({ ok: false, failure: expected });
    }
  });

  it('shares its time between the calls that finding a number takes', async () => {
    graph.failSecond('timeout');

    expect(
      await client.findNumber({
        messagingAccountId: account.messagingAccountId,
        whatsappNumber: '573000000011',
        accessToken: TOKEN,
        timeoutMs: 100,
      }),
    ).toEqual({ ok: false, failure: { reason: 'timeout' } });
  });
});
