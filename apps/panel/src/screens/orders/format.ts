import type { OrderView, PaymentView } from '../../api.js';
import { ORDER_STATUS_LABELS, PAYMENT_METHOD_LABELS } from '../../labels.js';

/** The restaurant is there, whatever the clock of the tablet says. */
const timeZone = 'America/Bogota';
const TIME = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone });
const DAY = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', timeZone });

export const formatTime = (iso: string): string => TIME.format(new Date(iso));

/** For an order that may be of another day. */
export const formatMoment = (iso: string): string =>
  `${DAY.format(new Date(iso))}, ${formatTime(iso)}`;

/** Who left the order as it is, and when. The hour already ends with a period. */
export function lastChangeOf({ status, lastChange: { by, staffName, at } }: OrderView): string {
  const when = formatMoment(at);
  switch (by) {
    case 'staff':
      return `${ORDER_STATUS_LABELS[status]}. Lo marcó ${staffName ?? 'un encargado'} el ${when}`;
    case 'customer':
      return `${ORDER_STATUS_LABELS[status]} por el cliente el ${when}`;
    case 'system':
      return `${ORDER_STATUS_LABELS[status]} desde el ${when}`;
  }
}

/** How they said they would pay. */
export const promisedPaymentOf = ({ paymentMethod }: OrderView): string =>
  `Paga con: ${PAYMENT_METHOD_LABELS[paymentMethod]}`;

export function paymentStateOf(payment: PaymentView): string {
  switch (payment.status) {
    case 'pending':
      return 'Sin pagar';
    case 'receipt_received':
      return 'Comprobante recibido';
    case 'paid':
      return `Pagado con: ${PAYMENT_METHOD_LABELS[payment.paidWith]}`;
  }
}
