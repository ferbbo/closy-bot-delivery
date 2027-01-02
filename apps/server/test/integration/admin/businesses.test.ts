import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import type { BusinessesMonth, BusinessMetrics } from '../../../src/admin/api.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import type {
  MessageAuthor,
  OrderStatus,
  OutboxStatus,
  TakenBy,
} from '../../../src/platform/database/generated/enums.js';
import { createConversation, createRestaurant } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';
import { type Api, newAdmin, startApi } from './admin-app.js';

/** In the middle of January, and far from the limits of the month. */
const JANUARY = '2027-01-15T15:00:00Z';
const minutesAfter = (moment: string, minutes: number) =>
  new Date(Date.parse(moment) + minutes * 60_000).toISOString();

describe('F-29: the numbers of each business', () => {
  let db: TestDatabase;
  let api: Api;
  let cookie: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    api = await startApi(db, new FakeClock('2027-02-01T04:59:00Z'));
    cookie = await newAdmin(api);
  });

  afterAll(async () => {
    await api.close();
    await db.drop();
  });

  /** A restaurant with one conversation, and how to leave things in it at a given moment. */
  const newBusiness = async () => {
    const { restaurantId, staffUserId } = await createRestaurant(db.owner);
    const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
      db.database.withRestaurant(restaurantId, work);
    const { customerId, conversationId, deliveryZoneId } = await inRestaurant(async (context) => ({
      ...(await createConversation(context)),
      deliveryZoneId: (
        await context.tx.deliveryZone.create({ data: { restaurantId, name: 'Centro', fee: 5_000 } })
      ).id,
    }));
    const inConversation = { restaurantId, conversationId };
    return {
      restaurantId,
      order: (
        status: OrderStatus,
        {
          at = JANUARY,
          total = 25_000,
          takenBy = 'bot',
        }: { at?: string; total?: number; takenBy?: TakenBy } = {},
      ) =>
        inRestaurant(async ({ tx }) => {
          const cart = await tx.cart.create({ data: { ...inConversation, closedAt: at } });
          await tx.order.create({
            data: {
              ...{ ...inConversation, customerId, cartId: cart.id, deliveryZoneId },
              ...{ code: randomUUID(), status, takenBy, createdAt: at, total },
              ...{ subtotal: total - 5_000, deliveryFee: 5_000 },
              ...{ paymentMethod: 'cash', address: 'Calle 1 # 2-3' },
            },
          });
        }),
      message: (author: MessageAuthor, at = JANUARY) =>
        inRestaurant(({ tx }) =>
          tx.message.create({
            data: {
              ...{ ...inConversation, author, kind: 'text', createdAt: at },
              ...(author === 'customer' && { whatsappMessageId: `wamid.${randomUUID()}` }),
              ...(author === 'staff' && { staffUserId }),
            },
          }),
        ),
      send: (status: OutboxStatus, at = JANUARY) =>
        inRestaurant(({ tx }) =>
          tx.outboxMessage.create({
            data: {
              ...{ ...inConversation, status, text: 'Hola', createdAt: at },
              idempotencyKey: randomUUID(),
              ...(!['pending', 'failed'].includes(status) && {
                whatsappMessageId: `wamid.${randomUUID()}`,
              }),
            },
          }),
        ),
      use: (
        used: { inputTokens?: number; outputTokens?: number; audioSeconds?: number },
        at = JANUARY,
      ) =>
        inRestaurant(({ tx }) =>
          tx.usageEntry.create({ data: { ...inConversation, ...used, createdAt: at } }),
        ),
    };
  };

  const read = async (month?: string) => {
    const { status, body } = await api.get(
      `admin/businesses${month === undefined ? '' : `?month=${month}`}`,
      cookie,
    );
    expect(status).toBe(200);
    return body as BusinessesMonth;
  };
  const metricsOf = async (
    { restaurantId }: { restaurantId: string },
    month = '2027-01',
  ): Promise<BusinessMetrics | undefined> =>
    (await read(month)).businesses.find((business) => business.restaurantId === restaurantId);

  const NOTHING = {
    name: 'Restaurante de prueba',
    orders: {
      ...{ managed: 0, managedWithHelp: 0, delivered: 0, inProgress: 0 },
      ...{ awaitingApproval: 0, cancelled: 0, rejected: 0 },
    },
    sales: 0,
    conversations: 0,
    conversationsWithStaff: 0,
    usage: { messagesSent: 0, inputTokens: 0, outputTokens: 0, audioSeconds: 0 },
  };

  it('T-45: counts as managed what reached the kitchen and was not cancelled, with its sales', async () => {
    const business = await newBusiness();
    await business.order('pending_approval', { total: 900_000 });
    await business.order('confirmed', { total: 10_000 });
    await business.order('preparing', { total: 20_000 });
    await business.order('on_the_way', { total: 30_000 });
    await business.order('delivered', { total: 40_000 });
    await business.order('delivered', { total: 50_000 });
    await business.order('cancelled', { total: 900_000 });
    await business.order('rejected', { total: 900_000 });
    await business.order('delivered', { total: 900_000, takenBy: 'staff' });

    expect(await metricsOf(business)).toMatchObject({
      orders: {
        ...{ managed: 5, managedWithHelp: 0, delivered: 2, inProgress: 3 },
        ...{ awaitingApproval: 1, cancelled: 1, rejected: 1 },
      },
      sales: 150_000,
    });
  });

  it('tells apart the orders where somebody of the restaurant wrote before', async () => {
    const business = await newBusiness();
    await business.message('customer', minutesAfter(JANUARY, -30));
    await business.order('delivered', { at: minutesAfter(JANUARY, -20) });
    await business.message('staff', minutesAfter(JANUARY, -10));
    await business.order('delivered', { at: JANUARY });
    await business.order('delivered', { at: minutesAfter(JANUARY, 10) });
    await business.message('staff', minutesAfter(JANUARY, 20));

    expect(await metricsOf(business)).toMatchObject({
      orders: { managed: 3, managedWithHelp: 1 },
      conversations: 1,
      conversationsWithStaff: 1,
    });
  });

  it('adds up what was used, without the messages that Meta did not accept', async () => {
    const business = await newBusiness();
    for (const status of ['sent', 'delivered', 'read', 'pending', 'failed'] as const) {
      await business.send(status);
    }
    await business.use({ inputTokens: 1_000, outputTokens: 50 });
    await business.use({ inputTokens: 2_000, outputTokens: 70 });
    await business.use({ audioSeconds: 12 });

    expect((await metricsOf(business))?.usage).toEqual({
      ...{ messagesSent: 3, inputTokens: 3_000, outputTokens: 120, audioSeconds: 12 },
    });
  });

  it('T-45: each thing is in its month of Bogotá', async () => {
    const business = await newBusiness();
    for (const at of ['2027-01-01T04:59:59.999Z', '2027-01-01T05:00:00Z']) {
      await business.order('delivered', { at, total: 10_000 });
      await business.message('customer', at);
      await business.send('sent', at);
      await business.use({ inputTokens: 10 }, at);
    }
    const once = {
      ...{ orders: { managed: 1 }, sales: 10_000, conversations: 1 },
      usage: { messagesSent: 1, inputTokens: 10 },
    };

    expect(await metricsOf(business, '2026-12')).toMatchObject(once);
    expect(await metricsOf(business, '2027-01')).toMatchObject(once);
    expect(await metricsOf(business, '2027-02')).toMatchObject(NOTHING);
  });

  it('T-45: never mixes two businesses, and shows the ones without movement', async () => {
    const [one, other, still] = [await newBusiness(), await newBusiness(), await newBusiness()];
    await one.order('delivered', { total: 10_000 });
    await one.use({ inputTokens: 1 });
    await other.order('delivered', { total: 20_000 });
    await other.use({ inputTokens: 2 });

    expect(await metricsOf(one)).toMatchObject({ sales: 10_000, usage: { inputTokens: 1 } });
    expect(await metricsOf(other)).toMatchObject({ sales: 20_000, usage: { inputTokens: 2 } });
    expect(await metricsOf(still)).toEqual({ restaurantId: still.restaurantId, ...NOTHING });
  });

  it('without a month it is the current one, which ends at midnight in Bogotá', async () => {
    expect(await read()).toMatchObject({ month: '2027-01', currentMonth: '2027-01' });
    expect(await read('2026-12')).toMatchObject({ month: '2026-12', currentMonth: '2027-01' });
  });

  it('refuses what is not a month, and whoever has no session', async () => {
    for (const month of ['2027-13', 'enero', '']) {
      expect((await api.get(`admin/businesses?month=${month}`, cookie)).status).toBe(400);
    }
    expect((await api.get('admin/businesses?month=2027-01&month=2027-02', cookie)).status).toBe(
      400,
    );
    expect((await api.get('admin/businesses')).status).toBe(401);
  });
});
