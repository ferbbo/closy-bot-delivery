import { cn } from 'cn';
import { MessageCircle, Phone } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';

import { formatPesos, type OrderStatus, type OrderView } from '../../api.js';
import { Button } from '../../components/ui/button.js';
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
import { ORDER_STATUS_LABELS } from '../../labels.js';
import { conversationHref, PATHS } from '../../links.js';
import { MarkPaid } from '../payments/MarkPaid.js';
import type { OrderCard } from './api.js';
import { hasEnded } from './queue.js';
import { formatMoment, lastChangeOf, promisedPaymentOf } from './format.js';
import {
  Advances,
  callOf,
  HOLD_LABELS,
  Items,
  PaymentBadge,
  Problem,
  SeenButton,
  waitClassOf,
} from './OrderParts.js';
import { Receipt } from './Receipt.js';
import { useLiveRead } from './use-live-read.js';
import { type OrderActions, type Stop, useOrderActions } from './use-order-actions.js';
import { useWaits, type Wait } from './wait.js';

interface OrderDetailProps {
  orderId: string;
  /** The list has to change too, even if the alert does not come. */
  onChange: () => Promise<void>;
}

/** One order, however old: other screens link here. What can be done with it is always at hand. */
export function OrderDetail({ orderId, onChange }: OrderDetailProps) {
  const { data: card, readAt, problem, reload } = useLiveRead<OrderCard>(`orders/${orderId}`);
  const actions = useOrderActions(() => Promise.all([reload(), onChange()]));
  const waitOf = useWaits(readAt);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-card">
      <div className="@container grid content-start gap-4 p-4 rail:min-h-0 rail:flex-1 rail:overflow-y-auto lg:p-5">
        <Button asChild variant="outline" className="justify-self-start lg:hidden">
          <a href={`#/${PATHS.orders}`}>Volver a los pedidos</a>
        </Button>
        <Problem actions={actions} />
        {problem === 'not_found' && <p>Ese pedido no existe en este restaurante.</p>}
        {problem === 'no_answer' && (
          <p className="font-semibold text-destructive" role="alert">
            No se pudo leer el pedido. Sigue intentando solo.
          </p>
        )}
        {card && <Order card={card} wait={waitOf(card)} actions={actions} />}
      </div>
      {card && <ActionBar card={card} actions={actions} />}
    </div>
  );
}

function Order({ card, wait, actions }: { card: OrderCard; wait: Wait; actions: OrderActions }) {
  const { order } = card;
  const { customer, payment } = order;
  const call = callOf(card);
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="text-4xl leading-none font-extrabold tracking-tight">
          <span className="sr-only">Pedido </span>
          {order.code}
        </h2>
        <p className="flex-[1_1_12rem]">{lastChangeOf(order)}</p>
        {!hasEnded(card) && (
          <p
            className={cn(
              'rounded-lg px-3.5 py-1.5 text-xl font-extrabold',
              waitClassOf(card, wait),
            )}
          >
            {wait.amount} {wait.unit}
          </p>
        )}
      </header>
      {call !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-call py-2 pr-2 pl-4 text-call-foreground">
          <p className="text-lg font-extrabold">{call}</p>
          <SeenButton
            card={card}
            actions={actions}
            className="bg-foreground text-white hover:bg-foreground/90"
          />
        </div>
      )}
      {order.hold && (
        <p className="rounded-xl bg-call px-4 py-3 font-bold">{HOLD_LABELS[order.hold]}</p>
      )}
      <Progress status={order.status} />
      <div className="grid items-start gap-x-7 gap-y-5 wrap-anywhere @min-[34rem]:grid-cols-[minmax(0,1fr)_15.5rem]">
        <section aria-label="Comanda" className="grid gap-3">
          <Items order={order} withPrices />
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 [&_dd]:text-right">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd>{formatPesos(order.subtotal)}</dd>
            <dt className="text-muted-foreground">Domicilio</dt>
            <dd>{formatPesos(order.deliveryFee)}</dd>
            <dt className="text-xl font-extrabold">Total</dt>
            <dd className="text-xl font-extrabold">{formatPesos(order.total)}</dd>
          </dl>
        </section>
        <div className="grid gap-5">
          <section aria-label="Cliente" className="grid gap-1">
            <h3 className="text-lg font-extrabold">{customer.name ?? 'Cliente sin nombre'}</h3>
            <p>{order.address}</p>
            <p className="text-muted-foreground">
              +{customer.phone}. Pidió el {formatMoment(order.createdAt)}
            </p>
          </section>
          <section aria-label="Pago" className="grid justify-items-start gap-2.5">
            <h3 className="text-lg font-extrabold">Pago</h3>
            {payment.status !== 'paid' && <p>{promisedPaymentOf(order)}</p>}
            <PaymentBadge order={order} />
            <MarkPaid order={order} />
            {payment.receiptMessageId !== null && (
              <Receipt
                key={payment.receiptMessageId}
                orderId={order.id}
                messageId={payment.receiptMessageId}
                actions={actions}
              />
            )}
          </section>
        </div>
      </div>
    </>
  );
}

const STEPS = [
  'confirmed',
  'preparing',
  'on_the_way',
  'delivered',
] as const satisfies OrderStatus[];

/** How far it is. An order that was cancelled or rejected goes nowhere. */
function Progress({ status }: { status: OrderStatus }) {
  if (status === 'cancelled' || status === 'rejected') {
    return null;
  }
  const at = STEPS.findIndex((step) => step === status);
  return (
    <ol className="grid grid-cols-4 gap-1.5 text-sm" aria-label="Avance del pedido">
      {STEPS.map((step, index) => (
        <li
          key={step}
          aria-current={index === at ? 'step' : undefined}
          className={cn(
            'border-t-6 pt-1.5 text-muted-foreground',
            index <= at && 'border-primary',
            index === at && 'font-extrabold text-foreground',
          )}
        >
          {ORDER_STATUS_LABELS[step]}
        </li>
      ))}
    </ol>
  );
}

/** Always in the same place, whatever the order holds: nobody has to look for the next step. */
function ActionBar({ card, actions }: { card: OrderCard; actions: OrderActions }) {
  const { order } = card;
  return (
    <div
      className="sticky bottom-0 flex flex-none flex-wrap gap-2 border-t bg-card px-4 py-3 lg:px-5"
      role="group"
      aria-label="Acciones del pedido"
    >
      {STOPS.filter((to) => order.staffMoves.includes(to)).map((to) => (
        <StopDialog key={to} to={to} order={order} actions={actions} />
      ))}
      <Button asChild variant="secondary" className="min-h-14 px-4">
        <a href={conversationHref(order.conversationId)} aria-label="Abrir el chat">
          <MessageCircle aria-hidden /> <span className="max-[30rem]:sr-only">Chat</span>
        </a>
      </Button>
      <Button asChild variant="secondary" className="min-h-14 px-4">
        <a href={`tel:+${order.customer.phone}`}>
          <Phone aria-hidden /> <span className="max-[30rem]:sr-only">Llamar</span>
        </a>
      </Button>
      <Advances
        card={card}
        actions={actions}
        className="min-h-14 basis-48 text-lg font-extrabold"
      />
    </div>
  );
}

const STOPS = ['rejected', 'cancelled'] as const satisfies Stop[];

const STOP_LABELS: Record<Stop, string> = {
  rejected: 'Rechazar el pedido',
  cancelled: 'Cancelar el pedido',
};

/** In the bar, where they share the row with everything else that can be done. */
const STOP_SHORT_LABELS: Record<Stop, string> = { rejected: 'Rechazar', cancelled: 'Cancelar' };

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
          variant="ghost"
          className="min-h-14 px-3 text-destructive"
          disabled={actions.isSending}
          aria-label={STOP_LABELS[to]}
        >
          {STOP_SHORT_LABELS[to]}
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
