import type { EscalationReason, OutboxStatus } from '../../api.js';
import type { AttentionView, ConversationView, ThreadMessageView } from './api.js';

/** The restaurant is there, whatever the clock of the tablet says. */
const DAY = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'America/Bogota',
});

export const formatDay = (iso: string): string => DAY.format(new Date(iso));

export const REASON_LABELS: Record<EscalationReason, string> = {
  customer_request: 'Pidió hablar con una persona',
  stalled: 'El bot no logró avanzar',
  sensitive_topic: 'Es una queja, un insulto o una devolución',
  out_of_coverage: 'Está fuera de las zonas de domicilio',
  large_order: 'Hizo un pedido grande',
  order_in_preparation: 'Quiere cambiar o cancelar un pedido que ya está en cocina',
  order_with_payment: 'Quiere cambiar o cancelar un pedido con un pago',
  limit_reached: 'La conversación se alargó demasiado para el bot',
  system_failure: 'El bot tuvo una falla',
};

export const DELIVERY_LABELS: Record<OutboxStatus, string> = {
  pending: 'Enviando…',
  sent: 'Enviado',
  delivered: 'Entregado',
  read: 'Leído',
  failed: 'No le llegó',
};

export const nameOf = ({ customer }: ConversationView): string =>
  customer.name ?? `+${customer.phone}`;

/** The bot passed it to a person, and nobody has taken it. */
export const isWaiting = ({ attention }: ConversationView): boolean =>
  attention.mode === 'human' && attention.staff === null;

export function attentionOf(attention: AttentionView, staffUserId: string): string {
  if (attention.mode === 'bot') {
    return 'La atiende el bot';
  }
  if (attention.staff === null) {
    return 'Espera a una persona';
  }
  return attention.staff.staffUserId === staffUserId
    ? 'La tienes tú'
    : `La tiene ${attention.staff.name}`;
}

/** In a line, for the list. */
export function summaryOf({ author, kind, text, staffName }: ThreadMessageView): string {
  const said = text ?? KIND_LABELS[kind];
  switch (author) {
    case 'customer':
      return said;
    case 'bot':
      return `Bot: ${said}`;
    case 'staff':
      return `${staffName ?? 'Encargado'}: ${said}`;
  }
}

export const KIND_LABELS: Record<ThreadMessageView['kind'], string> = {
  text: 'Mensaje sin texto',
  audio: 'Nota de voz',
  image: 'Foto',
  unsupported: 'Algo que el panel no puede mostrar',
};
