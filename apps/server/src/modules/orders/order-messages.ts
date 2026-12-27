import { formatPesos } from '../../platform/text/pesos.js';
import type { Order, OrderHold } from './orders.js';

export type AnnouncedOrder = Pick<Order, 'code' | 'total' | 'hold' | 'paymentMethod' | 'payment'>;

const WAITS_FOR: Record<OrderHold, string> = {
  large_order: 'Por su valor, el restaurante lo revisa antes de prepararlo.',
  prepayment: 'El restaurante lo prepara cuando reciba el pago.',
};

const STOPPED = {
  cancelled: 'El restaurante canceló tu pedido',
  rejected: 'El restaurante no puede tomar tu pedido',
} as const;

export function confirmedText({ code, total }: AnnouncedOrder): string {
  return `Tu pedido ${code} quedó confirmado. Total: ${formatPesos(total)}.`;
}

export function waitingText(order: AnnouncedOrder): string {
  return `Recibimos tu pedido ${order.code}. Total: ${formatPesos(order.total)}.${whyItWaits(order)}`;
}

export function modifiedText(order: AnnouncedOrder): string {
  return `Tu pedido ${order.code} quedó actualizado. Total: ${formatPesos(order.total)}.${whyItWaits(order)}`;
}

/** The reason has its own line: a person wrote it, with or without a final period. */
export function stoppedText(
  { code, paymentMethod, payment }: AnnouncedOrder,
  status: keyof typeof STOPPED,
  reason: string,
): string {
  const mayBePaid = paymentMethod !== 'cash' || payment.status !== 'pending';
  return [
    `${STOPPED[status]} ${code}.`,
    `Motivo: ${reason}`,
    ...(mayBePaid ? ['Si ya pagaste, responde a este mensaje para resolver la devolución.'] : []),
  ].join('\n');
}

function whyItWaits({ hold }: AnnouncedOrder): string {
  return hold === null ? '' : ` ${WAITS_FOR[hold]} Te avisamos por aquí.`;
}
