import { useState } from 'react';

import type { OrderConflict, OrderStatus, OrderView } from '../../api.js';
import { ApiError, usePanel } from '../../panel-context.js';
import type { OrderCard } from './api.js';
import { lastChangeOf } from './format.js';

/** The ones that end an order early need a reason, which the customer reads (D-77). */
export type Stop = Extract<OrderStatus, 'cancelled' | 'rejected'>;
export type Advance = Exclude<OrderStatus, Stop | 'pending_approval'>;

export interface OrderActions {
  /** While it is, no button works: a second tap could land on another order. */
  isSending: boolean;
  /** Why the last one did not happen, to say it. */
  problem: string | null;
  forgetProblem: () => void;
  /** Each one says if it was done. */
  advance: (card: OrderCard, to: Advance) => Promise<boolean>;
  stop: (order: OrderView, to: Stop, reason: string) => Promise<boolean>;
  markSeen: (orderId: string, version: string) => Promise<boolean>;
  assignReceipt: (orderId: string, messageId: string) => Promise<boolean>;
}

/** What a person does with an order. Afterwards the screen reads it again, done or not. */
export function useOrderActions(reload: () => Promise<unknown>): OrderActions {
  const { api } = usePanel();
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const put = async (path: string, body: unknown): Promise<boolean> => {
    setIsSending(true);
    setProblem(null);
    let isDone = true;
    try {
      await api.send('PUT', `orders/${path}`, body);
    } catch (error) {
      isDone = false;
      setProblem(problemOf(error));
    }
    await reload();
    setIsSending(false);
    return isDone;
  };

  return {
    isSending,
    problem,
    forgetProblem: () => {
      setProblem(null);
    },
    advance: ({ order, ticket }, to) =>
      put(`${order.id}/status`, { to, ...(ticket?.isCalling && { seenVersion: ticket.version }) }),
    stop: ({ id }, to, reason) => put(`${id}/status`, { to, reason }),
    markSeen: (orderId, version) => put(`${orderId}/ticket/seen`, { version }),
    assignReceipt: (orderId, messageId) => put(`${orderId}/receipt`, { messageId }),
  };
}

function problemOf(error: unknown): string {
  const { status, body } = error instanceof ApiError ? error : { status: undefined, body: null };
  switch (status) {
    case 409: {
      const { code, order } = body as OrderConflict;
      return code === 'already_paid'
        ? `El pedido ${order.code} ya está pagado: no recibe otro comprobante.`
        : `No se cambió el pedido ${order.code}, alguien lo hizo antes. ${lastChangeOf(order)}`;
    }
    case 404:
      return 'Ese pedido no se encontró. Revisa la lista e intenta otra vez.';
    case null:
      return 'El panel no respondió. Mira cómo quedó el pedido antes de intentar otra vez.';
    default:
      return 'El panel tuvo un problema. Intenta otra vez en un minuto.';
  }
}
