import type { OrderStatus, PaymentMethod } from './api.js';

/** The words of the glossary (docs/modelo-de-datos.md), the same in every screen. */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_approval: 'Por aprobar',
  confirmed: 'Confirmado',
  preparing: 'En preparación',
  on_the_way: 'En camino',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
  rejected: 'Rechazado',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  nequi: 'Nequi',
  transfer: 'Transferencia',
};
