import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Order } from '../../../src/modules/orders/orders.js';
import { FakePayments } from '../../../src/modules/orders/fake-payments.js';
import { OrderViews } from '../../../src/panel/order-views/order-views.js';
import { StaffNames } from '../../../src/panel/staff-names/staff-names.js';
import type { RestaurantContext } from '../../../src/platform/database/database.js';
import { fakeOrdersHarness } from '../../support/contracts/fake-orders-harness.js';
import { newTurn } from '../../support/contracts/orders-harness.js';
import { createConversation, createRestaurant, createStaffUser } from '../support/fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

/** The orders are fake; the people they name are in Postgres. */
describe('OrderViews', () => {
  const views = new OrderViews(new StaffNames());
  const { orders, clock, createDraft } = fakeOrdersHarness();
  const payments = new FakePayments(orders);
  let db: TestDatabase;
  let restaurantId: string;
  let ana: string;
  let luis: string;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    ({ restaurantId } = await createRestaurant(db.owner));
    ana = await createStaffUser(db.owner, restaurantId);
    luis = await createStaffUser(db.owner, restaurantId);
    await db.owner.query(
      `UPDATE staff_users SET name = CASE id WHEN $1 THEN 'Ana' ELSE 'Luis' END, active = id <> $2
       WHERE id IN ($1, $2)`,
      [ana, luis],
    );
  });

  const inRestaurant = <T>(work: (context: RestaurantContext) => Promise<T>) =>
    db.database.withRestaurant(restaurantId, work);

  const createOrder = (phone: string, name: string | null): Promise<Order> =>
    inRestaurant(async (context) => {
      const customer = await createConversation(context, phone);
      await context.tx.customer.update({ where: { id: customer.customerId }, data: { name } });
      const draft = await createDraft(restaurantId, customer);
      const takenBy = { kind: 'bot', turn: newTurn() } as const;
      return (await orders.create(context, { ...draft, takenBy })).order;
    });

  it('shows the order with the names of everyone, as JSON', async () => {
    const order = await createOrder('573001234567', 'María <b>');
    const createdAt = clock.now().toISOString();

    const view = await inRestaurant((context) => views.ofOne(context, order));

    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    expect(view).toEqual({
      id: order.id,
      code: order.code,
      conversationId: order.conversationId,
      createdAt,
      takenBy: 'bot',
      customer: { name: 'María <b>', phone: '573001234567' },
      items: [
        {
          name: 'Hamburguesa',
          quantity: 2,
          modifiers: ['Queso'],
          notes: 'Sin cebolla',
          total: 54_000,
        },
        { name: 'Papas', quantity: 1, modifiers: [], notes: '', total: 8_000 },
      ],
      address: 'Calle 1 # 2-3, Centro',
      paymentMethod: 'cash',
      subtotal: 62_000,
      deliveryFee: 5_000,
      total: 67_000,
      status: 'confirmed',
      hold: null,
      lastChange: { by: 'system', staffName: null, at: createdAt },
      staffMoves: ['preparing', 'rejected', 'cancelled'],
      payment: { status: 'pending', receiptMessageId: null },
    });
  });

  it('says who moved it and who marked it paid, also if they no longer work there', async () => {
    const { id: orderId } = await createOrder('573001234567', null);
    const view = await inRestaurant(async (context) => {
      const by = { kind: 'staff', staffUserId: ana } as const;
      await orders.transition(context, { orderId, by, to: 'preparing' });
      const paid = await payments.markPaid(context, {
        orderId,
        paidWith: 'nequi',
        staffUserId: luis,
      });
      return 'order' in paid ? views.ofOne(context, paid.order) : null;
    });

    expect(view).toMatchObject({
      customer: { name: null },
      lastChange: { by: 'staff', staffName: 'Ana' },
      payment: {
        status: 'paid',
        receiptMessageId: null,
        paidWith: 'nequi',
        paidAt: clock.now().toISOString(),
        paidByName: 'Luis',
      },
    });
  });

  it('keeps the order of the list, with each one its customer', async () => {
    const first = await createOrder('573001111111', 'Uno');
    const second = await createOrder('573002222222', 'Dos');

    const list = (wanted: Order[]) => inRestaurant((context) => views.of(context, wanted));

    expect((await list([second, first])).map(({ customer }) => customer.name)).toEqual([
      'Dos',
      'Uno',
    ]);
    expect(await list([])).toEqual([]);
  });

  it('fails instead of showing an order in another restaurant', async () => {
    const order = await createOrder('573001234567', 'María');
    const { restaurantId: otherId } = await createRestaurant(db.owner);

    await expect(
      db.database.withRestaurant(otherId, (context) => views.ofOne(context, order)),
    ).rejects.toThrow('un cliente que no es de su restaurante');
  });

  it('gives the names of the staff on their own, and only of this restaurant', async () => {
    const { staffUserId: stranger } = await createRestaurant(db.owner);

    const nameOf = await inRestaurant((context) =>
      new StaffNames().of(context, [ana, luis, stranger]),
    );

    expect([nameOf(luis), nameOf(ana)]).toEqual(['Luis', 'Ana']);
    expect(() => nameOf(stranger)).toThrow('alguien que no es de su restaurante');
  });
});
