import { createHash } from 'node:crypto';

import { MESSAGE_TEXT_LIMIT } from '../../platform/config/limits.js';
import type { PaymentMethod } from '../../platform/database/generated/enums.js';
import { formatPesos } from '../../platform/text/pesos.js';
import { itemTotalOf, type OrderContent, type OrderItem, totalsOf } from '../orders/orders.js';
import type { OrderSummary } from './cart.js';

const PAYMENT_METHOD_NAMES: Record<PaymentMethod, string> = {
  cash: 'efectivo',
  nequi: 'Nequi',
  transfer: 'transferencia',
};

const NOTES_ARE_KEPT = 'Las notas de cada plato quedan como las pediste.';

/** Everything the customer confirms, with what it costs now. */
export function summaryOf(content: OrderContent): OrderSummary {
  const totals = totalsOf(content);
  return { content, ...totals, text: textOf(content, totals.total) };
}

/**
 * It changes with anything that the customer confirms, also with a price or a name of the menu, and
 * with the order that the cart changes, if any (T-17).
 */
export function fingerprintOf(content: OrderContent, editsOrderId: string | null): string {
  return createHash('sha256')
    .update(JSON.stringify([editsOrderId, content]))
    .digest('hex');
}

/** Every dish keeps its line and its price. If they do not fit, the notes give way first. */
function textOf(content: OrderContent, total: number): string {
  const complete = write(content, total, (item) => describe(item, item.notes));
  if (complete.length <= MESSAGE_TEXT_LIMIT) {
    return complete;
  }
  const withoutNotes = write(content, total, (item) => describe(item), NOTES_ARE_KEPT);
  if (withoutNotes.length <= MESSAGE_TEXT_LIMIT) {
    return withoutNotes;
  }
  const rest = write(content, total, () => '', NOTES_ARE_KEPT);
  // Below one, `clip` would keep the end of the name instead of its start.
  const room = Math.max(1, Math.floor((MESSAGE_TEXT_LIMIT - rest.length) / content.items.length));
  return write(content, total, (item) => clip(describe(item), room), NOTES_ARE_KEPT);
}

function write(
  { items, address, deliveryFee, paymentMethod }: OrderContent,
  total: number,
  nameOf: (item: OrderItem) => string,
  ...notice: string[]
): string {
  return [
    ...items.map(
      (item) => `${item.quantity.toString()} × ${nameOf(item)}: ${formatPesos(itemTotalOf(item))}`,
    ),
    ...notice,
    `Domicilio a ${address}: ${formatPesos(deliveryFee)}`,
    `Pago: ${PAYMENT_METHOD_NAMES[paymentMethod]}`,
    `*Total: ${formatPesos(total)}*`,
  ].join('\n');
}

function describe({ name, modifiers }: OrderItem, notes = ''): string {
  const details = [...modifiers.map((modifier) => modifier.name), notes].filter(Boolean);
  return details.length > 0 ? `${name} (${details.join(', ')})` : name;
}

/** Without leaving half of an emoji at the end. */
function clip(text: string, length: number): string {
  return text.length <= length
    ? text
    : `${text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}
