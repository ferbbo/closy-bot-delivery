import type { OrderView } from '../../api.js';
import { PAYMENT_METHOD_LABELS } from '../../labels.js';
import { formatMoment } from '../orders/format.js';

/** Who marked it, with what and when. Null if it is not paid. The hour already ends with a period. */
export function paidLineOf({ payment }: OrderView): string | null {
  return payment.status === 'paid'
    ? `${payment.paidByName} lo marcó pagado con ${PAYMENT_METHOD_LABELS[payment.paidWith]} el ${formatMoment(payment.paidAt)}`
    : null;
}
