import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { OrderContent } from '../../../src/modules/orders/orders.js';
import { RECENT_ORDERS_LIMIT } from '../../../src/platform/config/limits.js';
import type { OrderStatus } from '../../../src/platform/database/generated/enums.js';
import {
  type Draft,
  EXAMPLE_TOTAL,
  newTurn,
  orderSteps,
  type OrdersHarness,
} from './orders-harness.js';

/** Copied from docs/modelo-de-datos.md (D-12), and how to get to each status. */
const TABLE: Record<
  OrderStatus,
  {
    path: Exclude<OrderStatus, 'pending_approval'>[];
    staff: OrderStatus[];
    customerCancels: boolean;
  }
> = {
  pending_approval: {
    path: [],
    staff: ['confirmed', 'rejected', 'cancelled'],
    customerCancels: true,
  },
  confirmed: {
    path: ['confirmed'],
    staff: ['cancelled', 'preparing', 'rejected'],
    customerCancels: true,
  },
  preparing: {
    path: ['confirmed', 'preparing'],
    staff: ['on_the_way', 'cancelled'],
    customerCancels: false,
  },
  on_the_way: {
    path: ['confirmed', 'preparing', 'on_the_way'],
    staff: ['delivered'],
    customerCancels: false,
  },
  delivered: {
    path: ['confirmed', 'preparing', 'on_the_way', 'delivered'],
    staff: [],
    customerCancels: false,
  },
  cancelled: { path: ['cancelled'], staff: [], customerCancels: false },
  rejected: { path: ['rejected'], staff: [], customerCancels: false },
};
const STATUSES = Object.keys(TABLE) as OrderStatus[];
const STAFF_TARGETS = [
  'confirmed',
  'preparing',
  'on_the_way',
  'delivered',
  'cancelled',
  'rejected',
] as const;

/**
 * What every implementation of `Orders` must meet, without what depends on the payment: that is in
 * `describePaymentsContract`.
 */
export function describeOrdersContract(name: string, create: () => Promise<OrdersHarness>): void {
  describe(`contract of the orders: ${name}`, () => {
    let harness: OrdersHarness;
    let steps: ReturnType<typeof orderSteps>;
    let restaurantId: string;
    let staffUserId: string;
    let draft: Draft;

    beforeAll(async () => {
      harness = await create();
    });

    afterAll(async () => {
      await harness.close();
    });

    beforeEach(async () => {
      restaurantId = await harness.createRestaurant();
      staffUserId = await harness.createStaffUser(restaurantId);
      draft = await harness.createDraft(restaurantId);
      steps = orderSteps(harness, restaurantId);
    });

    const staff = () => ({ kind: 'staff', staffUserId }) as const;
    const holdEverything = () => harness.configure(restaurantId, { approvalThreshold: 0 });

    /** Everything a change may leave behind. */
    const traces = async (orderId: string) => ({
      order: await steps.get(orderId),
      history: await steps.history(orderId),
      messages: steps.messages(draft.conversationId).length,
      tickets: steps.tickets(orderId),
      alerts: steps.alerts(orderId),
    });

    describe('create', () => {
      it('T-18 confirms it, whatever the payment method, with one ticket and one message', async () => {
        for (const paymentMethod of ['cash', 'nequi', 'transfer'] as const) {
          const next = await harness.createDraft(restaurantId);
          const turn = newTurn();
          const content = { ...next.content, paymentMethod };
          const order = await steps.create({ ...next, content }, { kind: 'bot', turn });

          expect(order).toMatchObject({
            ...content,
            cartId: next.cartId,
            conversationId: next.conversationId,
            customerId: next.customerId,
            subtotal: 62_000,
            total: EXAMPLE_TOTAL,
            status: 'confirmed',
            hold: null,
            payment: { status: 'pending' },
            takenBy: 'bot',
            lastTransition: { by: { kind: 'system' }, at: harness.clock.now() },
            createdAt: harness.clock.now(),
          });
          expect(await steps.get(order.id)).toEqual(order);
          expect(steps.tickets(order.id)).toEqual([
            {
              orderId: order.id,
              orderCode: order.code,
              items: [
                { name: 'Hamburguesa', quantity: 2, modifiers: ['Queso'], notes: 'Sin cebolla' },
                { name: 'Papas', quantity: 1, modifiers: [], notes: '' },
              ],
              address: 'Calle 1 # 2-3, Centro',
              total: EXAMPLE_TOTAL,
              paymentMethod,
            },
          ]);
          const messages = steps.messages(next.conversationId);
          expect(messages).toMatchObject([{ restaurantId, origin: turn }]);
          expect(messages[0]?.text).toContain(order.code);
          expect(messages[0]?.text).toContain('$67.000');
          expect(steps.alerts(order.id)).toEqual(['kitchen_ticket_published']);
          expect(await steps.history(order.id)).toEqual([
            { kind: 'transition', from: null, to: 'confirmed', by: { kind: 'system' } },
          ]);
        }
      });

      it('T-18 holds one above the threshold, without a ticket, and says so in the turn', async () => {
        await harness.configure(restaurantId, { approvalThreshold: EXAMPLE_TOTAL - 1 });
        const turn = newTurn();
        const order = await steps.create(draft, { kind: 'bot', turn });

        expect(order).toMatchObject({ status: 'pending_approval', hold: 'large_order' });
        expect(steps.tickets(order.id)).toEqual([]);
        expect(steps.messages(draft.conversationId)).toMatchObject([{ origin: turn }]);
        expect(steps.alerts(order.id)).toEqual(['order_awaits_approval']);
        expect(await steps.history(order.id)).toEqual([
          { kind: 'transition', from: null, to: 'pending_approval', by: { kind: 'system' } },
        ]);
      });

      it('does not hold one of exactly the threshold', async () => {
        await harness.configure(restaurantId, { approvalThreshold: EXAMPLE_TOTAL });

        expect(await steps.create(draft)).toMatchObject({ status: 'confirmed', hold: null });
      });

      it('F-21 records that a person took it, and tells the customer with a notice', async () => {
        const order = await steps.create(draft, staff());

        expect(order).toMatchObject({ takenBy: 'staff', lastTransition: { by: staff() } });
        expect(steps.messages(draft.conversationId)).toMatchObject([
          { origin: { kind: 'order_notice', orderId: order.id, status: 'confirmed' } },
        ]);
      });

      it('says nothing when a person takes one that waits for approval', async () => {
        await holdEverything();
        await steps.create(draft, staff());

        expect(steps.messages(draft.conversationId)).toEqual([]);
      });

      it('T-16 a cart produces a single order, also in parallel', async () => {
        const confirm = () =>
          harness.inRestaurant(restaurantId, (context) =>
            harness.orders.create(context, { ...draft, takenBy: { kind: 'bot', turn: newTurn() } }),
          );

        const both = await Promise.all([confirm(), confirm()]);
        const third = await confirm();

        expect(both.map(({ outcome }) => outcome).sort()).toEqual(['already_created', 'created']);
        expect(third.outcome).toBe('already_created');
        const [orderId, ...others] = new Set([...both, third].map(({ order }) => order.id));
        expect(others).toEqual([]);
        expect(steps.tickets(orderId ?? '')).toHaveLength(1);
        expect(steps.messages(draft.conversationId)).toHaveLength(1);
        expect(await steps.history(orderId ?? '')).toHaveLength(1);
      });

      it('gives each order of the restaurant its own code', async () => {
        const drafts = await Promise.all(
          Array.from({ length: 5 }, () => harness.createDraft(restaurantId)),
        );
        const created = await Promise.all(drafts.map((next) => steps.create(next)));

        expect(new Set(created.map(({ code }) => code)).size).toBe(5);
      });

      it('refuses an order without anything to cook', async () => {
        await expect(
          steps.create({ ...draft, content: { ...draft.content, items: [] } }),
        ).rejects.toThrow('Un pedido necesita platos');
      });
    });

    describe('transition', () => {
      const reach = async (status: OrderStatus) => {
        await holdEverything();
        const { id } = await steps.create(draft);
        await steps.moveThrough(id, staffUserId, TABLE[status].path);
        return id;
      };

      it.each(STATUSES)('T-19 a person only moves it as the table says, from %s', async (from) => {
        const orderId = await reach(from);
        const before = await traces(orderId);
        expect(before.order.status).toBe(from);
        expect([...before.order.staffMoves].sort()).toEqual([...TABLE[from].staff].sort());

        for (const to of STAFF_TARGETS.filter((target) => !TABLE[from].staff.includes(target))) {
          expect(await steps.move(orderId, staffUserId, to)).toEqual({
            outcome: 'not_allowed',
            order: before.order,
          });
        }
        expect(await traces(orderId)).toEqual(before);
      });

      it.each(
        STATUSES.flatMap((from) =>
          STAFF_TARGETS.filter((to) => TABLE[from].staff.includes(to)).map((to) => ({ from, to })),
        ),
      )('T-21 T-25 moves it from $from to $to, with who did it', async ({ from, to }) => {
        const orderId = await reach(from);
        const before = await traces(orderId);
        harness.clock.advance(60_000);

        const result = await steps.move(orderId, staffUserId, to);

        const after = await traces(orderId);
        expect(result).toEqual({ outcome: 'changed', order: after.order });
        expect(after.order).toMatchObject({
          status: to,
          hold: null,
          total: EXAMPLE_TOTAL,
          lastTransition: { by: staff(), at: harness.clock.now() },
        });
        expect(after.history).toEqual([
          ...before.history,
          { kind: 'transition', from, to, by: staff() },
        ]);
        // Only what the customer has to know: confirmed, cancelled or rejected.
        const notified = ['confirmed', 'cancelled', 'rejected'].includes(to);
        const news = steps.messages(draft.conversationId).slice(before.messages);
        expect(news.map(({ origin }) => origin)).toEqual(
          notified ? [{ kind: 'order_notice', orderId, status: to }] : [],
        );
        if (to === 'cancelled' || to === 'rejected') {
          expect(news[0]?.text).toContain('Se acabó el pan');
        }
        expect(after.tickets).toHaveLength(
          from === 'pending_approval' && to !== 'confirmed' ? 0 : 1,
        );
        expect(after.alerts.slice(before.alerts.length)).toEqual([
          to === 'confirmed' ? 'kitchen_ticket_published' : 'order_changed',
        ]);
      });

      it.each(['', '   ', 'a'.repeat(201)])(
        'refuses a reason that the customer could not read: "%s"',
        async (reason) => {
          const orderId = await reach('confirmed');
          const before = await traces(orderId);

          await expect(
            steps.transition({ orderId, by: staff(), to: 'rejected', reason }),
          ).rejects.toThrow('Falta un motivo válido');
          expect(await traces(orderId)).toEqual(before);
        },
      );

      it('T-20 of two people who do the same at once, one does it and the other sees who', async () => {
        const orderId = await reach('confirmed');
        const other = await harness.createStaffUser(restaurantId);

        const both = await Promise.all([
          steps.move(orderId, staffUserId, 'preparing'),
          steps.move(orderId, other, 'preparing'),
        ]);

        expect(both.map(({ outcome }) => outcome).sort()).toEqual(['changed', 'not_allowed']);
        const winner = both[0].outcome === 'changed' ? staffUserId : other;
        const refused = both.find(({ outcome }) => outcome === 'not_allowed');
        expect(refused).toMatchObject({
          order: {
            status: 'preparing',
            lastTransition: { by: { kind: 'staff', staffUserId: winner } },
          },
        });
      });

      it.each(STATUSES)(
        'F-07 the customer cancels it only before the kitchen, from %s',
        async (from) => {
          const orderId = await reach(from);
          const before = await traces(orderId);
          const { customerCancels } = TABLE[from];
          expect(before.order.cancellationBlock).toBe(customerCancels ? null : 'too_late');

          const result = await steps.transition({
            orderId,
            by: { kind: 'customer', customerId: draft.customerId },
            to: 'cancelled',
          });

          const after = await traces(orderId);
          if (!customerCancels) {
            expect(result).toEqual({ outcome: 'not_allowed', order: before.order });
            expect(after).toEqual(before);
            return;
          }
          expect(result).toEqual({ outcome: 'changed', order: after.order });
          expect(after.order).toMatchObject({
            status: 'cancelled',
            lastTransition: { by: { kind: 'customer' } },
          });
          // T-23. The answer to the customer is the one of the turn.
          expect(after.alerts.at(-1)).toBe('order_cancelled_by_customer');
          expect(after.alerts).toHaveLength(before.alerts.length + 1);
          expect(after.messages).toBe(before.messages);
        },
      );

      it('does not let the customer cancel what the kitchen starts at the same time', async () => {
        const orderId = await reach('confirmed');

        const both = await Promise.all([
          steps.move(orderId, staffUserId, 'preparing'),
          steps.transition({
            orderId,
            by: { kind: 'customer', customerId: draft.customerId },
            to: 'cancelled',
          }),
        ]);

        expect(both.map(({ outcome }) => outcome).sort()).toEqual(['changed', 'not_allowed']);
      });

      it('T-29 does not find the order of another customer or restaurant', async () => {
        const orderId = await reach('confirmed');
        const stranger = await harness.createDraft(restaurantId);
        const otherRestaurantId = await harness.createRestaurant();
        const otherStaff = await harness.createStaffUser(otherRestaurantId);
        const before = await traces(orderId);

        expect(
          await steps.transition({
            orderId,
            by: { kind: 'customer', customerId: stranger.customerId },
            to: 'cancelled',
          }),
        ).toEqual({ outcome: 'not_found' });
        expect(
          await steps.transition(
            { orderId, by: { kind: 'staff', staffUserId: otherStaff }, to: 'preparing' },
            otherRestaurantId,
          ),
        ).toEqual({ outcome: 'not_found' });
        expect(await steps.move(randomUUID(), staffUserId, 'preparing')).toEqual({
          outcome: 'not_found',
        });
        expect(await traces(orderId)).toEqual(before);
      });
    });

    describe('modify', () => {
      /** Three burgers and nothing else: 81.000 of food, 86.000 in total. */
      const bigger = (): OrderContent => ({
        ...draft.content,
        items: draft.content.items.slice(0, 1).map((item) => ({ ...item, quantity: 3 })),
        address: 'Carrera 4 # 5-6, Centro',
      });

      const modify = (
        orderId: string,
        { customerId = draft.customerId, content = bigger(), turn = newTurn() } = {},
      ) =>
        harness.inRestaurant(restaurantId, (context) =>
          harness.orders.modify(context, { orderId, customerId, content, turn }),
        );

      it('T-22 changes the order and the same ticket, and answers with the new total', async () => {
        const { id, code } = await steps.create(draft);
        const turn = newTurn();

        const result = await modify(id, { turn });

        const order = await steps.get(id);
        expect(result).toEqual({ outcome: 'modified', order });
        expect(order).toMatchObject({
          ...bigger(),
          code,
          status: 'confirmed',
          subtotal: 81_000,
          total: 86_000,
        });
        expect(steps.tickets(id)).toMatchObject([
          { items: [{ quantity: 3 }], address: 'Carrera 4 # 5-6, Centro', total: 86_000 },
        ]);
        expect(steps.alerts(id)).toEqual(['kitchen_ticket_published', 'kitchen_ticket_updated']);
        const answer = steps.messages(draft.conversationId).at(-1);
        expect(answer).toMatchObject({ origin: turn });
        expect(answer?.text).toContain(code);
        expect(answer?.text).toContain('$86.000');
        expect((await steps.history(id)).at(-1)).toEqual({
          kind: 'modification',
          by: { kind: 'customer' },
        });
      });

      it('changes one that waits for approval, which has no limit nor ticket', async () => {
        await holdEverything();
        const { id, modificationLimit, modificationBlock } = await steps.create(draft);
        expect({ modificationLimit, modificationBlock }).toEqual({
          modificationLimit: null,
          modificationBlock: null,
        });

        expect(await modify(id)).toMatchObject({
          outcome: 'modified',
          order: { status: 'pending_approval', total: 86_000 },
        });
        expect(steps.tickets(id)).toEqual([]);
        expect(steps.alerts(id)).toEqual(['order_awaits_approval', 'order_changed']);
      });

      it('one that is no longer large still waits for a person', async () => {
        await harness.configure(restaurantId, { approvalThreshold: EXAMPLE_TOTAL });
        const { id } = await steps.create({ ...draft, content: bigger() });

        expect(await modify(id, { content: draft.content })).toMatchObject({
          outcome: 'modified',
          order: { status: 'pending_approval', hold: 'large_order', total: EXAMPLE_TOTAL },
        });
      });

      it('does not let a confirmed order grow beyond what needs approval', async () => {
        await harness.configure(restaurantId, { approvalThreshold: 85_999 });
        const { id, modificationLimit } = await steps.create(draft);
        expect(modificationLimit).toBe(85_999);
        const before = await traces(id);

        expect(await modify(id)).toEqual({
          outcome: 'blocked',
          reason: 'over_limit',
          order: before.order,
        });
        expect(await traces(id)).toEqual(before);

        await harness.configure(restaurantId, { approvalThreshold: 86_000 });
        expect(await modify(id)).toMatchObject({ outcome: 'modified' });
      });

      it.each(['preparing', 'on_the_way', 'delivered', 'cancelled', 'rejected'] as const)(
        'T-22 does not change one that is %s',
        async (status) => {
          await holdEverything();
          const { id } = await steps.create(draft);
          await steps.moveThrough(id, staffUserId, TABLE[status].path);
          const before = await traces(id);
          expect(before.order.modificationBlock).toBe('too_late');

          expect(await modify(id)).toEqual({
            outcome: 'blocked',
            reason: 'too_late',
            order: before.order,
          });
          expect(await traces(id)).toEqual(before);
        },
      );

      it('T-29 does not find the order of another customer', async () => {
        const { id } = await steps.create(draft);
        const { customerId } = await harness.createDraft(restaurantId);
        const before = await traces(id);

        expect(await modify(id, { customerId })).toEqual({ outcome: 'not_found' });
        expect(await modify(randomUUID())).toEqual({ outcome: 'not_found' });
        expect(await traces(id)).toEqual(before);
      });
    });

    describe('reading', () => {
      it('finds the order of a cart', async () => {
        const getByCart = () =>
          harness.inRestaurant(restaurantId, (context) =>
            harness.orders.getByCart(context, draft.cartId),
          );
        expect(await getByCart()).toBeNull();

        const order = await steps.create(draft);

        expect(await getByCart()).toEqual(order);
      });

      it('T-29 lists the last orders of a customer from the newest, and of nobody else', async () => {
        await steps.create(await harness.createDraft(restaurantId));
        const ids: string[] = [];
        let next = draft;
        for (let made = 0; made <= RECENT_ORDERS_LIMIT; made += 1) {
          ids.unshift((await steps.create(next)).id);
          next = await harness.createDraft(restaurantId, draft);
        }

        const listed = await harness.inRestaurant(restaurantId, (context) =>
          harness.orders.listOfCustomer(context, draft.customerId),
        );

        expect(listed.map(({ id }) => id)).toEqual(ids.slice(0, RECENT_ORDERS_LIMIT));
      });

      it('lists for the panel what has not ended and what changed lately, from the oldest', async () => {
        const staffUserId = await harness.createStaffUser(restaurantId);
        const create = async () => (await steps.create(await harness.createDraft(restaurantId))).id;
        const [waiting, cooking, oldCancelled, delivered, rejected] = [
          await create(),
          await create(),
          await create(),
          await create(),
          await create(),
        ];
        await steps.moveThrough(cooking, staffUserId, ['preparing']);
        await steps.moveThrough(oldCancelled, staffUserId, ['cancelled']);
        harness.clock.advance(60_000);
        const changedSince = harness.clock.now();
        await steps.moveThrough(delivered, staffUserId, ['preparing', 'on_the_way', 'delivered']);
        await steps.moveThrough(rejected, staffUserId, ['rejected']);

        const listed = await harness.inRestaurant(restaurantId, (context) =>
          harness.orders.listForPanel(context, { changedSince }),
        );

        expect(listed.map(({ id }) => id)).toEqual([waiting, cooking, delivered, rejected]);
        expect(listed[1]).toEqual(await steps.get(cooking));
      });

      it('does not show anything to another restaurant', async () => {
        const { id } = await steps.create(draft);
        const otherRestaurantId = await harness.createRestaurant();

        const seen = await harness.inRestaurant(otherRestaurantId, async (context) => [
          await harness.orders.get(context, id),
          await harness.orders.getByCart(context, draft.cartId),
          ...(await harness.orders.listOfCustomer(context, draft.customerId)),
          ...(await harness.orders.listForPanel(context, { changedSince: new Date(0) })),
        ]);

        expect(seen).toEqual([null, null]);
      });
    });
  });
}
