import { useState } from 'react';

import { formatPesos, type OrderView } from '../../api.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardFooter, CardHeader } from '../../components/ui/card.js';
import { conversationHref, orderHref, PATHS } from '../../links.js';
import { useTellCount } from '../../nav-counts.js';
import { useRoute } from '../../shell/use-route.js';
import { formatMoment, paymentStateOf, promisedPaymentOf } from '../orders/format.js';
import { useLiveRead } from '../orders/use-live-read.js';
import { PaidDialog } from './PaidDialog.js';

/** What was delivered and nobody has paid, from the oldest (F-28). */
export function ReceivablesScreen() {
  const { data: orders, problem, reload } = useLiveRead<OrderView[]>('payments');
  useTellCount(PATHS.receivables, orders?.length ?? 0);
  const isCurrent = useRoute().path === PATHS.receivables;

  return (
    <div className="grid gap-4">
      <h1>Por cobrar</h1>
      {problem !== null && (
        <p className="font-semibold text-destructive" role="alert">
          No se pudo leer lo que falta por cobrar. Sigue intentando solo.
        </p>
      )}
      {/* Only while it is seen: its dialog would stay on top of another screen. */}
      {isCurrent && orders && <Receivables orders={orders} onChange={reload} />}
    </div>
  );
}

function Receivables({ orders, onChange }: { orders: OrderView[]; onChange: () => Promise<void> }) {
  // Here and not in its card, which goes away if another tablet marks it in the meantime.
  const [marking, setMarking] = useState<OrderView | null>(null);

  return (
    <>
      {orders.length === 0 && <p>Todo lo entregado está pagado.</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-start gap-3">
        {orders.map((order) => (
          <Receivable key={order.id} order={order} onMark={setMarking} />
        ))}
      </div>
      {marking && (
        <PaidDialog
          order={marking}
          onAnswer={() => void onChange()}
          onClose={() => {
            setMarking(null);
          }}
        />
      )}
    </>
  );
}

function Receivable({ order, onMark }: { order: OrderView; onMark: (order: OrderView) => void }) {
  const { customer, payment } = order;
  return (
    <Card role="article" aria-label={`Pedido ${order.code}`} className="wrap-anywhere">
      <CardHeader className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0">
        <h2 className="text-3xl leading-tight font-bold">{order.code}</h2>
        <strong className="text-xl">{formatPesos(order.total)}</strong>
      </CardHeader>
      <CardContent className="grid gap-2.5">
        <p>
          {customer.name ?? `+${customer.phone}`} · {order.address}
        </p>
        <p className="text-muted-foreground">Entregado el {formatMoment(order.lastChange.at)}</p>
        <p>{promisedPaymentOf(order)}</p>
        {payment.status === 'receipt_received' && (
          <Badge variant="call">{paymentStateOf(payment)}</Badge>
        )}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Button
          type="button"
          className="flex-auto"
          onClick={() => {
            onMark(order);
          }}
        >
          Marcar pagado
        </Button>
        <Button asChild variant="outline" className="flex-auto">
          <a href={orderHref(order.id)}>Ver pedido</a>
        </Button>
        <Button asChild variant="outline" className="flex-auto">
          <a href={conversationHref(order.conversationId)}>Abrir el chat</a>
        </Button>
      </CardFooter>
    </Card>
  );
}
