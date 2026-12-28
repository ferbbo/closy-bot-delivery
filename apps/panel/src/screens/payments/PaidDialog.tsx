import { useState } from 'react';

import { formatPesos, type OrderConflict, type OrderView, type PaymentMethod } from '../../api.js';
import { Alert } from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.js';
import { ORDER_STATUS_LABELS, PAYMENT_METHOD_LABELS } from '../../labels.js';
import { ApiError, usePanel } from '../../panel-context.js';
import { paidLineOf } from './paid-line.js';

const METHODS = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];

interface PaidDialogProps {
  order: OrderView;
  /** The order once it is paid, by this person or before. Null if it failed: who knows how it is. */
  onAnswer: (paid: OrderView | null) => void;
  onClose: () => void;
}

/** It cannot be undone, so it takes two steps: opening it, and choosing how the money arrived. */
export function PaidDialog({ order, onAnswer, onClose }: PaidDialogProps) {
  const { api } = usePanel();
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Somebody marked it first: it stays open to say who. */
  const [markedBefore, setMarkedBefore] = useState<OrderView | null>(null);

  const mark = async (paidWith: PaymentMethod) => {
    setIsSending(true);
    setProblem(null);
    try {
      onAnswer(await api.send<OrderView>('PUT', `payments/${order.id}`, { paidWith }));
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const { order: marked } = error.body as OrderConflict;
        setMarkedBefore(marked);
        onAnswer(marked);
      } else {
        setProblem(problemOf(error));
        onAnswer(null);
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {order.code} · {formatPesos(order.total)}
          </DialogTitle>
          <DialogDescription>
            {markedBefore
              ? `Ya estaba pagado. ${paidLineOf(markedBefore) ?? ''}`
              : `¿Con qué pagó? Al pedir dijo: ${PAYMENT_METHOD_LABELS[order.paymentMethod]}. No se puede deshacer.`}
          </DialogDescription>
        </DialogHeader>
        {!markedBefore && (
          <>
            {isStopped(order) && (
              <p className="font-semibold">
                El pedido está {ORDER_STATUS_LABELS[order.status].toLowerCase()}: si pagó, el
                restaurante le devuelve el dinero.
              </p>
            )}
            {problem !== null && (
              <Alert variant="destructive" className="block font-semibold">
                {problem}
              </Alert>
            )}
            <div className="grid gap-2">
              {METHODS.map((method) => (
                <Button
                  key={method}
                  type="button"
                  disabled={isSending}
                  onClick={() => void mark(method)}
                >
                  {PAYMENT_METHOD_LABELS[method]}
                </Button>
              ))}
            </div>
          </>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {markedBefore ? 'Entendido' : 'Dejarlo como está'}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const isStopped = ({ status }: OrderView): boolean =>
  status === 'cancelled' || status === 'rejected';

function problemOf(error: unknown): string {
  const status = error instanceof ApiError ? error.status : undefined;
  switch (status) {
    case null:
      return 'El panel no respondió. Intenta otra vez: si ya había quedado pagado, te lo dice.';
    case 404:
      return 'Ese pedido no se encontró en este restaurante.';
    default:
      // It may have been marked: whatever is in the middle can fail after the API did it.
      return 'El panel tuvo un problema. Intenta otra vez: si ya había quedado pagado, te lo dice.';
  }
}
