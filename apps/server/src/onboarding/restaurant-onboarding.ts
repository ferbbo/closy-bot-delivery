import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';

import type { Catalog } from '../modules/catalog/catalog.js';
import { META_ACCOUNT_LIMIT_MS } from '../platform/config/limits.js';
import { PrismaClient, type Restaurant } from '../platform/database/generated/client.js';
import type { ExternalFailure } from '../platform/external/external-result.js';
import type { AccessTokenVault } from '../platform/whatsapp/access-token-vault.js';
import type { AccountNumber, MetaAccountClient } from '../platform/whatsapp/meta-account-client.js';
import type { RestaurantFile } from './restaurant-file.js';

/** To send and receive messages, and to subscribe the app to the account. */
const PERMISSIONS = ['whatsapp_business_messaging', 'whatsapp_business_management'];

const timeoutMs = META_ACCOUNT_LIMIT_MS;

export type MetaStep = 'token' | 'number' | 'subscribed' | 'webhook' | 'register' | 'subscribe';
export type Missing = 'menu' | 'zones' | 'staff';

export type OnboardingProblem =
  | { problem: 'meta_failed'; step: MetaStep; failure: ExternalFailure }
  | { problem: 'invalid_token' }
  | { problem: 'missing_permissions'; permissions: string[] }
  | { problem: 'unknown_number' }
  /** Registering it could leave the restaurant without the app of its phone. */
  | { problem: 'only_on_app' }
  /** The number is of a restaurant with this other name. */
  | { problem: 'other_restaurant'; name: string }
  /** A restaurant with this name has this other number. */
  | { problem: 'other_number'; whatsappNumber: string }
  | { problem: 'not_saved' }
  | { problem: 'sealed_token' }
  | { problem: 'not_ready'; missing: Missing[] }
  | { problem: 'no_webhook' }
  | { problem: 'pin_needed' };

type Outcome<Value> = ({ ok: true } & Value) | ({ ok: false } & OnboardingProblem);

interface Checked {
  number: AccountNumber;
  tokenExpiresAt: Date | null;
}

/**
 * Creates a restaurant and connects it with Meta. They are two steps because customers may already be
 * writing to the number: the bot starts to answer in the second one, with the menu loaded. Both may
 * be repeated.
 *
 * It connects as the owner of the tables, because the application cannot write `restaurants`. So no
 * row policy applies here, and everything it reads or writes names its restaurant.
 */
export class RestaurantOnboarding {
  private readonly prisma: PrismaClient;

  constructor(
    ownerUrl: string,
    private readonly meta: MetaAccountClient,
    private readonly vault: AccessTokenVault,
    private readonly catalog: Catalog,
    private readonly appSecret: string,
  ) {
    this.prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl }) });
  }

  close(): Promise<void> {
    return this.prisma.$disconnect();
  }

  /** It only reads from Meta. What the file does not mention, such as the limits, stays as it was. */
  async save(
    file: RestaurantFile,
    accessToken: string,
  ): Promise<Outcome<Checked & { answers: boolean; missing: Missing[] }>> {
    const checked = await this.check(file, accessToken);
    if (!checked.ok) {
      return checked;
    }
    const phoneNumberId = checked.number.id;
    // It happens when it is saved again, and when the account already had another number with us.
    let answers = false;
    if (checked.number.state === 'connected') {
      const subscribed = await this.meta.isSubscribed({
        appId: file.appId,
        messagingAccountId: file.messagingAccountId,
        accessToken,
        timeoutMs,
      });
      if (!subscribed.ok) {
        return failed('subscribed', subscribed.failure);
      }
      answers = subscribed.value;
    }
    // Meta gives the number another identifier when it moves to another account: it is the same
    // restaurant, with its orders and its customers.
    const stored = await this.prisma.restaurant.findMany({
      where: {
        OR: [
          { whatsappPhoneNumberId: phoneNumberId },
          { whatsappNumber: file.whatsappNumber },
          { name: file.name },
        ],
      },
      select: { id: true, name: true, whatsappNumber: true, whatsappPhoneNumberId: true },
    });
    const other = stored.find(({ name }) => name !== file.name);
    if (other) {
      return { ok: false, problem: 'other_restaurant', name: other.name };
    }
    const same =
      stored.find((restaurant) => restaurant.whatsappPhoneNumberId === phoneNumberId) ??
      stored.find(({ whatsappNumber }) => whatsappNumber === file.whatsappNumber);
    const [namesake] = stored;
    if (!same && namesake) {
      // Another row would leave behind its orders and its customers.
      const { whatsappNumber } = namesake;
      return { ok: false, problem: 'other_number', whatsappNumber };
    }
    const id = same?.id ?? randomUUID();
    const data = {
      ...settingsOf(file),
      whatsappPhoneNumberId: phoneNumberId,
      whatsappTokenEncrypted: this.vault.seal(id, accessToken),
    };
    const saved = await this.prisma.restaurant.upsert({
      where: { id },
      create: { id, ...data },
      update: data,
    });
    return { ...checked, answers, missing: await this.missingIn(saved) };
  }

  /** Changes Meta only after checking everything else. From then on, the bot answers. */
  async connect(
    file: RestaurantFile,
    pin: string | undefined,
  ): Promise<Outcome<Checked & { webhookUrl: string; registered: boolean }>> {
    const restaurant = await this.prisma.restaurant.findFirst({
      where: { whatsappNumber: file.whatsappNumber, name: file.name },
    });
    if (!restaurant || !hasSettings(restaurant, settingsOf(file))) {
      return { ok: false, problem: 'not_saved' };
    }
    const missing = await this.missingIn(restaurant);
    if (missing.length > 0) {
      return { ok: false, problem: 'not_ready', missing };
    }
    // The stored one, to be sure that the worker will be able to open it.
    const accessToken = this.vault.open(restaurant.id, restaurant.whatsappTokenEncrypted);
    if (accessToken === undefined) {
      return { ok: false, problem: 'sealed_token' };
    }
    const checked = await this.check(file, accessToken);
    if (!checked.ok) {
      return checked;
    }
    const { number } = checked;
    if (number.id !== restaurant.whatsappPhoneNumberId) {
      return { ok: false, problem: 'not_saved' };
    }
    const webhook = await this.meta.findWebhook({
      appId: file.appId,
      appSecret: this.appSecret,
      timeoutMs,
    });
    if (!webhook.ok) {
      return failed('webhook', webhook.failure);
    }
    if (!webhook.value) {
      return { ok: false, problem: 'no_webhook' };
    }
    const registered = number.state === 'to_register';
    if (registered) {
      if (pin === undefined || !/^\d{6}$/.test(pin)) {
        return { ok: false, problem: 'pin_needed' };
      }
      const registration = await this.meta.registerNumber({
        phoneNumberId: number.id,
        accessToken,
        pin,
        timeoutMs,
      });
      if (!registration.ok) {
        return failed('register', registration.failure);
      }
    }
    const subscription = await this.meta.subscribeApp({
      messagingAccountId: file.messagingAccountId,
      accessToken,
      timeoutMs,
    });
    return subscription.ok
      ? { ...checked, webhookUrl: webhook.value.url, registered }
      : failed('subscribe', subscription.failure);
  }

  /** That the token works for this app, and that it reaches the number. */
  private async check(file: RestaurantFile, accessToken: string): Promise<Outcome<Checked>> {
    const token = await this.meta.inspectToken({
      appId: file.appId,
      appSecret: this.appSecret,
      accessToken,
      timeoutMs,
    });
    if (!token.ok) {
      return failed('token', token.failure);
    }
    const { valid, permissions: granted, expiresAt } = token.value;
    if (!valid) {
      return { ok: false, problem: 'invalid_token' };
    }
    const permissions = PERMISSIONS.filter((permission) => !granted.includes(permission));
    if (permissions.length > 0) {
      return { ok: false, problem: 'missing_permissions', permissions };
    }
    const number = await this.meta.findNumber({
      messagingAccountId: file.messagingAccountId,
      whatsappNumber: file.whatsappNumber,
      accessToken,
      timeoutMs,
    });
    if (!number.ok) {
      return failed('number', number.failure);
    }
    if (!number.value) {
      return { ok: false, problem: 'unknown_number' };
    }
    return number.value.state === 'only_on_app'
      ? { ok: false, problem: 'only_on_app' }
      : { ok: true, number: number.value, tokenExpiresAt: expiresAt };
  }

  /** Without a menu or a zone the bot cannot sell; without staff, nobody sees the orders. */
  private missingIn({ id: restaurantId }: Restaurant): Promise<Missing[]> {
    return this.prisma.$transaction(async (tx) => {
      const context = { restaurantId, tx };
      const menu = await this.catalog.getMenu(context);
      const zones = await this.catalog.listDeliveryZones(context);
      const staff = await tx.staffUser.count({ where: { restaurantId, active: true } });
      return [
        ...(menu.length === 0 ? (['menu'] as const) : []),
        ...(zones.length === 0 ? (['zones'] as const) : []),
        ...(staff === 0 ? (['staff'] as const) : []),
      ];
    });
  }
}

/** The part of the file that is stored. The rest says where the number is in Meta. */
function settingsOf(file: RestaurantFile) {
  return {
    name: file.name,
    whatsappNumber: file.whatsappNumber,
    openingHours: file.openingHours,
    paymentMethods: file.paymentMethods,
    prepaymentPolicy: file.prepayment,
    policies: file.policies,
    faqs: file.faqs,
  };
}

function hasSettings(stored: Restaurant, settings: ReturnType<typeof settingsOf>): boolean {
  return Object.entries(settings).every(([name, value]) =>
    isDeepStrictEqual(stored[name as keyof typeof settings], value),
  );
}

function failed(step: MetaStep, failure: ExternalFailure): { ok: false } & OnboardingProblem {
  return { ok: false, problem: 'meta_failed', step, failure };
}
