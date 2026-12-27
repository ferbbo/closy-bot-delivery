import type { OrderStatus, PaymentMethod } from '../../../platform/database/generated/enums.js';
import { formatPesos } from '../../../platform/text/pesos.js';
import type { CartView } from '../../cart/cart.js';
import type { Product } from '../../catalog/catalog.js';
import type { Order, OrderHold, OrderPayment } from '../../orders/orders.js';

/**
 * What the model reads of each thing: only what the customer may see, and the figures as they are
 * written to them. A field that says nothing is left out, because every token is paid.
 */

export const PAYMENT_METHOD_NAMES: Record<PaymentMethod, string> = {
  cash: 'efectivo',
  nequi: 'Nequi',
  transfer: 'transferencia',
};

const STATUS_NAMES: Record<OrderStatus, string> = {
  pending_approval: 'por aprobar',
  confirmed: 'confirmado',
  preparing: 'en preparación',
  on_the_way: 'en camino',
  delivered: 'entregado',
  cancelled: 'cancelado',
  rejected: 'rechazado',
};

const PAYMENT_NAMES: Record<OrderPayment['status'], string> = {
  pending: 'pendiente',
  receipt_received: 'comprobante recibido, el restaurante no lo ha revisado',
  paid: 'pagado',
};

const WAITS_FOR: Record<OrderHold, string> = {
  large_order: 'que el restaurante lo revise, por su valor',
  prepayment: 'que el restaurante reciba el pago',
};

/** The notice of a stopped order asks the customer to answer if they paid (D-93). */
const IF_PAID =
  'Si el cliente dice que ya lo pagó, usa pedir_humano con sensitive_topic, aunque no pida la devolución.';

/** Text of the customer, between the marks that the instructions explain (D-124). */
export function fromCustomer(text: string): string {
  return `<cliente>${text.replaceAll('<', '‹')}</cliente>`;
}

/** The model copies them when it changes a note: they are ours, and nobody has to read them. */
export function withoutMarks(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(/<\/?cliente>/gu, '');
  }
  if (Array.isArray(value)) {
    return value.map(withoutMarks);
  }
  return typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withoutMarks(inner)]))
    : value;
}

/** One of `getMenu` or `searchMenu`: it only has what can be ordered. */
export function productView({
  id,
  name,
  description,
  price,
  modifierGroups,
}: Product): Record<string, unknown> {
  const options = modifierGroups
    .filter(({ modifiers }) => modifiers.length > 0)
    .map(({ name: group, minChoices: min, maxChoices: max, modifiers }) => ({
      group,
      min,
      max,
      choices: modifiers.map(({ id: modifierId, name: choice, additionalPrice }) => ({
        modifierId,
        name: choice,
        ...(additionalPrice > 0 && { extra: formatPesos(additionalPrice) }),
      })),
    }));
  return {
    productId: id,
    name,
    ...(description !== '' && { description }),
    price: formatPesos(price),
    ...(options.length > 0 && { options }),
  };
}

export function shortProductView({ name, price }: Product): object {
  return { name, price: formatPesos(price) };
}

export function cartView(
  { items, subtotal, delivery, paymentMethod, total }: CartView,
  changesOrder: boolean,
): object {
  return {
    items: items.map((item) => ({
      itemId: item.itemId,
      name: item.name,
      quantity: item.quantity,
      ...(item.modifiers.length > 0 && { options: item.modifiers }),
      ...(item.notes !== '' && { notes: fromCustomer(item.notes) }),
      total: formatPesos(item.total),
      ...(!item.available && { available: false }),
    })),
    subtotal: formatPesos(subtotal),
    delivery: delivery && {
      address: fromCustomer(delivery.address),
      zone: delivery.zoneName,
      fee: formatPesos(delivery.fee),
    },
    paymentMethod: paymentMethod && PAYMENT_METHOD_NAMES[paymentMethod],
    total: total === null ? null : formatPesos(total),
    /** The order stays as it is until this cart is confirmed. */
    changesOrder,
  };
}

export function orderView({
  code,
  status,
  hold,
  items,
  total,
  paymentMethod,
  payment,
}: Order): object {
  return {
    code,
    status: STATUS_NAMES[status],
    ...(hold !== null && { waitsFor: WAITS_FOR[hold] }),
    items: items.map(({ name, quantity }) => `${quantity.toString()} × ${name}`),
    total: formatPesos(total),
    paymentMethod: PAYMENT_METHOD_NAMES[paymentMethod],
    payment: PAYMENT_NAMES[payment.status],
    ...((status === 'cancelled' || status === 'rejected') && { note: IF_PAID }),
  };
}
