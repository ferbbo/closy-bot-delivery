import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { Payments } from '../../../src/modules/orders/payments.js';
import type { PaymentMethod } from '../../../src/platform/database/generated/enums.js';
import {
  type Draft,
  EXAMPLE_TOTAL,
  newTurn,
  orderSteps,
  type OrdersHarness,
} from './orders-harness.js';

export interface PaymentsHarness extends OrdersHarness {
  payments: Payments;
  /** A message of that customer with an image, whose file is already in the bucket. */
  createImage: (restaurantId: string, conversationId: string) => Promise<string>;
}

const PATH_TO_DELIVERED = ['preparing', 'on_the_way', 'delivered'] as const;

/** What every implementation of `Payments` must meet, together with the `Orders` that it pays. */
export function describePaymentsContract(
  name: string,
  create: () => Promise<PaymentsHarness>,
): void {
  describe(`contract of the payments: ${name}`, () => {
    let harness: PaymentsHarness;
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
    const payingWith = (paymentMethod: PaymentMethod, from = draft): Draft => ({
      ...from,
      content: { ...from.content, paymentMethod },
    });

    const image = () => harness.createImage(restaurantId, draft.conversationId);

    const register = (messageId: string, customerId = draft.customerId) =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.payments.registerReceipt(context, { customerId, messageId }),
      );

    const assign = (orderId: string, messageId: string) =>
      harness.inRestaurant(restaurantId, (context) =>
        harness.payments.assignReceipt(context, { orderId, messageId, staffUserId }),
      );

    const markPaid = (orderId: string, by = staffUserId, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.payments.markPaid(context, { orderId, paidWith: 'nequi', staffUserId: by }),
      );

    const receivables = async (inRestaurant = restaurantId) =>
      (
        await harness.inRestaurant(inRestaurant, (context) =>
          harness.payments.listReceivables(context),
        )
      ).map(({ id }) => id);

    const receiptUrl = (orderId: string, inRestaurant = restaurantId) =>
      harness.inRestaurant(inRestaurant, (context) =>
        harness.payments.receiptUrl(context, orderId),
      );

    describe('registerReceipt', () => {
      it('T-24 joins the newest unpaid order, also delivered, without paying nor moving it', async () => {
        const older = await steps.create(draft);
        const newest = await steps.create(await harness.createDraft(restaurantId, draft));
        await steps.moveThrough(newest.id, staffUserId, [...PATH_TO_DELIVERED]);
        const messages = steps.messages(draft.conversationId).length;
        const messageId = await image();

        const result = await register(messageId);

        const order = await steps.get(newest.id);
        expect(result).toEqual({ outcome: 'attached', order });
        expect(order).toMatchObject({
          status: 'delivered',
          payment: { status: 'receipt_received', receiptMessageId: messageId },
        });
        expect(await steps.get(older.id)).toEqual(older);
        expect(steps.alerts(newest.id).at(-1)).toBe('payment_receipt_received');
        expect((await steps.history(newest.id)).at(-1)).toEqual({
          kind: 'payment',
          from: 'pending',
          to: 'receipt_received',
          by: { kind: 'customer' },
        });
        // The turn acknowledges it.
        expect(steps.messages(draft.conversationId)).toHaveLength(messages);
      });

      it('T-24 skips what is paid, cancelled or rejected', async () => {
        const [unpaid, paid, cancelled, rejected] = [
          await steps.create(draft),
          await steps.create(await harness.createDraft(restaurantId, draft)),
          await steps.create(await harness.createDraft(restaurantId, draft)),
          await steps.create(await harness.createDraft(restaurantId, draft)),
        ];
        await markPaid(paid.id);
        await steps.move(cancelled.id, staffUserId, 'cancelled');
        await steps.move(rejected.id, staffUserId, 'rejected');

        expect(await register(await image())).toMatchObject({ order: { id: unpaid.id } });

        await markPaid(unpaid.id);
        const before = await steps.get(unpaid.id);
        expect(await register(await image())).toEqual({ outcome: 'no_unpaid_order' });
        expect(await steps.get(unpaid.id)).toEqual(before);
      });

      it('keeps the newest image', async () => {
        const { id } = await steps.create(draft);
        await register(await image());
        const second = await image();
        await register(second);

        expect((await steps.get(id)).payment).toEqual({
          status: 'receipt_received',
          receiptMessageId: second,
        });
      });

      it('does not join the order of another customer', async () => {
        const order = await steps.create(draft);
        const other = await harness.createDraft(restaurantId);
        const theirs = await harness.createImage(restaurantId, other.conversationId);

        expect(await register(theirs, other.customerId)).toEqual({ outcome: 'no_unpaid_order' });
        expect(await steps.get(order.id)).toEqual(order);
      });
    });

    describe('assignReceipt', () => {
      it('F-25 moves the receipt to the order that the panel chooses', async () => {
        const chosen = await steps.create(draft);
        const newest = await steps.create(await harness.createDraft(restaurantId, draft));
        const messageId = await image();
        await register(messageId);

        expect(await assign(chosen.id, messageId)).toEqual({
          outcome: 'attached',
          order: await steps.get(chosen.id),
        });

        expect((await steps.get(chosen.id)).payment).toEqual({
          status: 'receipt_received',
          receiptMessageId: messageId,
        });
        expect((await steps.get(newest.id)).payment).toEqual({ status: 'pending' });
        expect((await steps.history(chosen.id)).at(-1)).toMatchObject({ by: staff() });
        expect((await steps.history(newest.id)).at(-1)).toEqual({
          kind: 'payment',
          from: 'receipt_received',
          to: 'pending',
          by: staff(),
        });
      });

      it('leaves the receipt of a paid order also there: a transfer may pay two', async () => {
        const second = await steps.create(draft);
        const first = await steps.create(await harness.createDraft(restaurantId, draft));
        const messageId = await image();
        await register(messageId);
        await markPaid(first.id);

        expect(await assign(second.id, messageId)).toMatchObject({ outcome: 'attached' });
        expect((await steps.get(first.id)).payment).toMatchObject({
          status: 'paid',
          receiptMessageId: messageId,
        });
      });

      it('does not touch a paid order, nor takes an image of someone else', async () => {
        const order = await steps.create(draft);
        const other = await harness.createDraft(restaurantId);
        const theirs = await harness.createImage(restaurantId, other.conversationId);

        expect(await assign(order.id, theirs)).toEqual({ outcome: 'not_found' });
        expect(await assign(order.id, randomUUID())).toEqual({ outcome: 'not_found' });
        expect(await assign(randomUUID(), await image())).toEqual({ outcome: 'not_found' });
        expect(await steps.get(order.id)).toEqual(order);

        await markPaid(order.id);
        const paid = await steps.get(order.id);
        expect(await assign(order.id, await image())).toEqual({
          outcome: 'already_paid',
          order: paid,
        });
      });
    });

    describe('markPaid', () => {
      it.each([
        { status: 'confirmed', path: [] },
        { status: 'delivered', path: [...PATH_TO_DELIVERED] },
      ])(
        'T-40 pays one that is $status without moving it nor writing to anyone',
        async ({ status, path }) => {
          const { id } = await steps.create(draft);
          await steps.moveThrough(id, staffUserId, path);
          const messages = steps.messages(draft.conversationId).length;
          harness.clock.advance(60_000);

          const result = await markPaid(id);

          const order = await steps.get(id);
          expect(result).toEqual({ outcome: 'paid', order });
          expect(order).toMatchObject({
            status,
            payment: {
              status: 'paid',
              receiptMessageId: null,
              paidWith: 'nequi',
              paidAt: harness.clock.now(),
              paidByStaffUserId: staffUserId,
            },
          });
          expect(steps.tickets(id)).toHaveLength(1);
          expect(steps.messages(draft.conversationId)).toHaveLength(messages);
          expect(steps.alerts(id).at(-1)).toBe('order_changed');
          expect((await steps.history(id)).at(-1)).toEqual({
            kind: 'payment',
            from: 'pending',
            to: 'paid',
            by: staff(),
          });
        },
      );

      it('T-39 records a single payment, also in parallel, and says who marked it', async () => {
        const { id } = await steps.create(draft);
        const other = await harness.createStaffUser(restaurantId);

        const both = await Promise.all([markPaid(id), markPaid(id, other)]);

        const winner = both[0].outcome === 'paid' ? staffUserId : other;
        expect(both.map(({ outcome }) => outcome).sort()).toEqual(['already_paid', 'paid']);
        const order = await steps.get(id);
        expect(order.payment).toMatchObject({ paidByStaffUserId: winner });
        expect(await markPaid(id)).toEqual({ outcome: 'already_paid', order });
        const payments = (await steps.history(id)).filter(({ kind }) => kind === 'payment');
        expect(payments).toHaveLength(1);
      });

      it('keeps the receipt', async () => {
        const { id } = await steps.create(draft);
        const messageId = await image();
        await register(messageId);
        await markPaid(id);

        expect((await steps.get(id)).payment).toMatchObject({ receiptMessageId: messageId });
      });

      it('does not find the order of another restaurant', async () => {
        const order = await steps.create(draft);
        const otherRestaurantId = await harness.createRestaurant();
        const stranger = await harness.createStaffUser(otherRestaurantId);

        expect(await markPaid(order.id, stranger, otherRestaurantId)).toEqual({
          outcome: 'not_found',
        });
        expect(await steps.get(order.id)).toEqual(order);
      });
    });

    describe('what the payment changes in an order', () => {
      it('T-23 the customer cannot cancel one that is paid; a person can, and it stays paid', async () => {
        const { id } = await steps.create(draft);
        await markPaid(id);
        const order = await steps.get(id);
        expect(order.cancellationBlock).toBe('paid');

        const by = { kind: 'customer', customerId: draft.customerId } as const;
        expect(await steps.transition({ orderId: id, by, to: 'cancelled' })).toEqual({
          outcome: 'paid',
          order,
        });
        expect(await steps.get(id)).toEqual(order);

        expect(await steps.move(id, staffUserId, 'cancelled')).toMatchObject({
          outcome: 'changed',
          order: { status: 'cancelled', payment: { status: 'paid' } },
        });
      });

      it('the customer can still cancel with a receipt that nobody checked', async () => {
        const { id } = await steps.create(draft);
        await register(await image());

        expect((await steps.get(id)).cancellationBlock).toBeNull();
      });

      it.each(['receipt', 'payment'])(
        'F-23 the bot does not modify one with a %s',
        async (step) => {
          const { id } = await steps.create(draft);
          await (step === 'receipt' ? register(await image()) : markPaid(id));
          const order = await steps.get(id);
          expect(order.modificationBlock).toBe('payment_started');

          const result = await harness.inRestaurant(restaurantId, (context) =>
            harness.orders.modify(context, {
              orderId: id,
              customerId: draft.customerId,
              content: { ...draft.content, address: 'Otra' },
              turn: newTurn(),
            }),
          );

          expect(result).toEqual({ outcome: 'blocked', reason: 'payment_started', order });
          expect(await steps.get(id)).toEqual(order);
        },
      );
    });

    describe('prepayment', () => {
      it('T-41 is not demanded by default', async () => {
        expect(await steps.create(payingWith('transfer'))).toMatchObject({ status: 'confirmed' });
      });

      it('T-41 holds a transfer until it is paid, which approves it', async () => {
        await harness.configure(restaurantId, { prepayment: 'transfer_only' });
        const { id, ...created } = await steps.create(payingWith('transfer'));
        expect(created).toMatchObject({ status: 'pending_approval', hold: 'prepayment' });
        expect(steps.tickets(id)).toEqual([]);
        expect(steps.alerts(id)).toEqual(['order_awaits_approval']);

        await register(await image());
        expect(await steps.get(id)).toMatchObject({ status: 'pending_approval' });

        expect(await markPaid(id)).toMatchObject({
          outcome: 'paid',
          order: { status: 'confirmed', hold: null, payment: { status: 'paid' } },
        });
        expect(steps.tickets(id)).toHaveLength(1);
        expect(steps.messages(draft.conversationId).at(-1)).toMatchObject({
          origin: { kind: 'order_notice', orderId: id, status: 'confirmed' },
        });
        expect((await steps.history(id)).slice(-2)).toEqual([
          { kind: 'payment', from: 'receipt_received', to: 'paid', by: staff() },
          { kind: 'transition', from: 'pending_approval', to: 'confirmed', by: staff() },
        ]);
        expect(steps.alerts(id).slice(2)).toEqual(['kitchen_ticket_published']);
      });

      it.each<{ method: PaymentMethod; status: string }>([
        { method: 'cash', status: 'confirmed' },
        { method: 'nequi', status: 'pending_approval' },
      ])('with transfers only, $method leaves it $status', async ({ method, status }) => {
        await harness.configure(restaurantId, { prepayment: 'transfer_only' });

        expect(await steps.create(payingWith(method))).toMatchObject({ status });
      });

      it('with new customers, holds until one of their orders is delivered', async () => {
        await harness.configure(restaurantId, { prepayment: 'new_customers' });
        const first = await steps.create(draft);
        expect(first).toMatchObject({ status: 'pending_approval', hold: 'prepayment' });
        await steps.moveThrough(first.id, staffUserId, ['confirmed', ...PATH_TO_DELIVERED]);

        const second = await steps.create(await harness.createDraft(restaurantId, draft));

        expect(second).toMatchObject({ status: 'confirmed' });
      });

      it('T-41 keeps what an order waits for, even if the policy changes later', async () => {
        await harness.configure(restaurantId, { prepayment: 'new_customers' });
        const { id } = await steps.create(draft);
        const other = await steps.create(await harness.createDraft(restaurantId, draft));
        await steps.moveThrough(other.id, staffUserId, ['confirmed', ...PATH_TO_DELIVERED]);
        await harness.configure(restaurantId, { prepayment: 'never' });

        expect(await steps.get(id)).toMatchObject({ hold: 'prepayment' });
        expect(await markPaid(id)).toMatchObject({ order: { status: 'confirmed' } });
      });

      it('T-41 a large order still needs a person after it is paid', async () => {
        await harness.configure(restaurantId, {
          prepayment: 'transfer_only',
          approvalThreshold: EXAMPLE_TOTAL - 1,
        });
        const { id, hold } = await steps.create(payingWith('transfer'));
        expect(hold).toBe('large_order');

        expect(await markPaid(id)).toMatchObject({
          outcome: 'paid',
          order: { status: 'pending_approval', hold: 'large_order' },
        });
        expect(steps.tickets(id)).toEqual([]);
        expect(steps.alerts(id).at(-1)).toBe('order_changed');
      });
    });

    describe('reading', () => {
      it('T-40 lists what was delivered and not paid, from the oldest', async () => {
        const first = await steps.create(draft);
        const second = await steps.create(await harness.createDraft(restaurantId));
        const cooking = await steps.create(await harness.createDraft(restaurantId));
        await steps.moveThrough(second.id, staffUserId, [...PATH_TO_DELIVERED]);
        await steps.moveThrough(first.id, staffUserId, [...PATH_TO_DELIVERED]);
        await steps.moveThrough(cooking.id, staffUserId, ['preparing']);

        expect(await receivables()).toEqual([first.id, second.id]);
        expect(await receivables(await harness.createRestaurant())).toEqual([]);

        await markPaid(first.id);
        expect(await receivables()).toEqual([second.id]);
      });

      it('brings a delivered order back to the panel when its payment changes', async () => {
        const { id } = await steps.create(draft);
        await steps.moveThrough(id, staffUserId, [...PATH_TO_DELIVERED]);
        harness.clock.advance(60_000);
        const changedSince = harness.clock.now();
        const listed = async () =>
          (
            await harness.inRestaurant(restaurantId, (context) =>
              harness.orders.listForPanel(context, { changedSince }),
            )
          ).map((order) => order.id);
        expect(await listed()).toEqual([]);

        await markPaid(id);

        expect(await listed()).toEqual([id]);
      });

      it('T-36 gives a link to the receipt only to its restaurant', async () => {
        const { id } = await steps.create(draft);
        expect(await receiptUrl(id)).toBeNull();
        await register(await image());

        expect(await receiptUrl(id)).toMatch(/^https:\/\//);
        expect(await receiptUrl(id, await harness.createRestaurant())).toBeNull();
      });
    });
  });
}
