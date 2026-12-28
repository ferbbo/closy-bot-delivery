import { cn } from 'cn';
import { type SubmitEvent, useState } from 'react';

import { formatPesos, type OrderView } from '../../api.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardFooter } from '../../components/ui/card.js';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../components/ui/dialog.js';
import { Label } from '../../components/ui/label.js';
import { Textarea } from '../../components/ui/textarea.js';
import { conversationHref, PATHS } from '../../links.js';
import { MarkPaid } from '../payments/MarkPaid.js';
import type { OrderCard } from './api.js';
import { formatMoment, lastChangeOf, paymentStateOf, promisedPaymentOf } from './format.js';
import { Advances, HOLD_LABELS, Items, Problem, TicketCall } from './OrderParts.js';
import { Receipt } from './Receipt.js';
import { useLiveRead } from './use-live-read.js';
import { type OrderActions, type Stop, useOrderActions } from './use-order-actions.js';

interface OrderDetailProps {
  orderId: string;
  /** The board has to change too, even if the alert does not come. */
  onChange: () => Promise<void>;
}

/** One order, however old: other screens link here. */
export function OrderDetail({ orderId, onChange }: OrderDetailProps) {
  const { data: card, problem, reload } = useLiveRead<OrderCard>(`orders/${orderId}`);
  const actions = useOrderActions(() => Promise.all([reload(), onChange()]));

  return (
    <div className="grid gap-4">
      <Button asChild variant="outline" className="justify-self-start">
        <a href={`#/${PATHS.orders}`}>Volver a los pedidos</a>
      </Button>
      <Problem actions={actions} />
      {problem === 'not_found' && <p>Ese pedido no existe en este restaurante.</p>}
      {problem === 'no_answer' && (
        <p className="font-semibold text-destructive" role="alert">
          No se pudo leer el pedido. Sigue intentando solo.
        </p>
      )}
      {card && <Order card={card} actions={actions} />}
    </div>
  );
}

function Order({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  const { order, ticket } = card;
  const { customer, payment } = order;
  return (
    <>
      <header>
        <h2 className="text-2xl font-bold">Pedido {order.code}</h2>
        <p>{lastChangeOf(order)}</p>
      </header>
      <div className="grid items-start gap-4 wrap-anywhere lg:grid-cols-2">
        <Card
          role="region"
          aria-label="Comanda"
          className={cn(ticket?.isCalling && 'border-t-call pt-0')}
        >
          <TicketCall card={card} actions={actions} />
          <CardContent className="grid gap-2.5">
            {order.hold && <p className="font-bold">{HOLD_LABELS[order.hold]}</p>}
            <Items order={order} withPrices />
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-dashed border-muted-foreground pt-2 [&_dd]:text-right">
              <dt>Subtotal</dt>
              <dd>{formatPesos(order.subtotal)}</dd>
              <dt>Domicilio</dt>
              <dd>{formatPesos(order.deliveryFee)}</dd>
              <dt className="font-bold">Total</dt>
              <dd className="font-bold">{formatPesos(order.total)}</dd>
            </dl>
          </CardContent>
          {order.staffMoves.length > 0 && (
            <CardFooter className="flex-wrap gap-2">
              <Advances card={card} actions={actions} />
              {STOPS.filter((to) => order.staffMoves.includes(to)).map((to) => (
                <StopDialog key={to} to={to} order={order} actions={actions} />
              ))}
            </CardFooter>
          )}
        </Card>
        <div className="grid gap-4">
          <Card role="region" aria-label="Cliente">
            <CardContent className="grid gap-2.5">
              <h3 className="text-xl font-bold">{customer.name ?? 'Cliente sin nombre'}</h3>
              <p>{order.address}</p>
              <p>Pidió el {formatMoment(order.createdAt)}</p>
            </CardContent>
            <CardFooter className="flex-wrap gap-2">
              <Button asChild variant="outline" className="flex-auto">
                <a href={`tel:+${customer.phone}`}>Llamar al +{customer.phone}</a>
              </Button>
              <Button asChild variant="outline" className="flex-auto">
                <a href={conversationHref(order.conversationId)}>Abrir el chat</a>
              </Button>
            </CardFooter>
          </Card>
          <Card role="region" aria-label="Pago">
            <CardContent className="grid gap-2.5">
              <h3 className="text-xl font-bold">Pago</h3>
              <p>
                {payment.status !== 'paid' && `${promisedPaymentOf(order)}. `}
                {paymentStateOf(payment)}
              </p>
              <MarkPaid order={order} />
              {payment.receiptMessageId !== null && (
                <Receipt
                  key={payment.receiptMessageId}
                  orderId={order.id}
                  messageId={payment.receiptMessageId}
                  actions={actions}
                />
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

const STOPS = ['rejected', 'cancelled'] as const satisfies Stop[];

const STOP_LABELS: Record<Stop, string> = {
  rejected: 'Rechazar el pedido',
  cancelled: 'Cancelar el pedido',
};

interface StopDialogProps {
  to: Stop;
  order: OrderView;
  actions: OrderActions;
}

/** Ending an order early cannot be undone: it takes two steps, and a reason. */
function StopDialog({ to, order, actions }: StopDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');

  const stop = async (event: SubmitEvent) => {
    event.preventDefault();
    if (await actions.stop(order, to, reason)) {
      setIsOpen(false);
    }
  };
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="flex-auto border-destructive text-destructive"
          disabled={actions.isSending}
        >
          {STOP_LABELS[to]}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form className="grid gap-4" onSubmit={(event) => void stop(event)}>
          <DialogHeader>
            <DialogTitle>
              {STOP_LABELS[to]} {order.code}
            </DialogTitle>
            <DialogDescription>
              No se puede deshacer.
              {order.payment.status === 'paid' &&
                ' Ya está pagado: la devolución la hace el restaurante.'}
            </DialogDescription>
          </DialogHeader>
          <Problem actions={actions} />
          <div className="grid gap-1.5">
            <Label htmlFor={`reason-${to}`}>Motivo. El cliente lo lee en WhatsApp.</Label>
            <Textarea
              id={`reason-${to}`}
              maxLength={200}
              required
              value={reason}
              onChange={({ target }) => {
                setReason(target.value);
              }}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Dejarlo como está
              </Button>
            </DialogClose>
            <Button
              type="submit"
              variant="destructive"
              disabled={actions.isSending || reason.trim() === ''}
            >
              {STOP_LABELS[to]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
