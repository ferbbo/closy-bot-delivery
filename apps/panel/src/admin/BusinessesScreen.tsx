import { cn } from 'cn';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';

import { Button } from '../components/ui/button.js';
import { Card } from '../components/ui/card.js';
import { isSignedOut } from '../shell/http.js';
import { type BusinessesMonth, type BusinessMetrics, formatPesos, readBusinesses } from './api.js';
import {
  formatAverage,
  formatAveragePesos,
  formatCount,
  formatMinutes,
  formatMonth,
  monthAfter,
} from './format.js';
import { totalOf } from './total.js';

type Totals = Omit<BusinessMetrics, 'restaurantId' | 'name'>;

interface Column {
  label: string;
  value: (metrics: Totals) => string;
  isMain?: boolean;
}

const ORDER_COLUMNS: readonly Column[] = [
  { label: 'Gestionados', value: ({ orders }) => formatCount(orders.managed), isMain: true },
  { label: 'Con ayuda', value: ({ orders }) => formatCount(orders.managedWithHelp) },
  { label: 'En curso', value: ({ orders }) => formatCount(orders.inProgress) },
  { label: 'Entregados', value: ({ orders }) => formatCount(orders.delivered) },
  { label: 'Por aprobar', value: ({ orders }) => formatCount(orders.awaitingApproval) },
  { label: 'Cancelados', value: ({ orders }) => formatCount(orders.cancelled) },
  { label: 'Rechazados', value: ({ orders }) => formatCount(orders.rejected) },
  { label: 'Ventas', value: ({ sales }) => formatPesos(sales) },
  {
    label: 'Ticket promedio',
    value: ({ sales, orders }) => formatAveragePesos(sales, orders.managed),
  },
];

const USAGE_COLUMNS: readonly Column[] = [
  { label: 'Conversaciones', value: ({ conversations }) => formatCount(conversations) },
  {
    label: 'Con una persona',
    value: ({ conversationsWithStaff }) => formatCount(conversationsWithStaff),
  },
  { label: 'Mensajes enviados', value: ({ usage }) => formatCount(usage.messagesSent) },
  {
    label: 'Mensajes por pedido',
    value: ({ usage, orders }) => formatAverage(usage.messagesSent, orders.managed),
  },
  { label: 'Tokens leídos', value: ({ usage }) => formatCount(usage.inputTokens) },
  { label: 'Tokens escritos', value: ({ usage }) => formatCount(usage.outputTokens) },
  {
    label: 'Tokens por pedido',
    value: ({ usage, orders }) =>
      formatAverage(usage.inputTokens + usage.outputTokens, orders.managed),
  },
  { label: 'Audio', value: ({ usage }) => formatMinutes(usage.audioSeconds) },
];

export function BusinessesScreen({ onExpired }: { onExpired: () => void }) {
  /** Null until somebody chooses one: the server knows which one is the current. */
  const [asked, setAsked] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<BusinessesMonth | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const expire = useEffectEvent(onExpired);

  useEffect(() => {
    let isOver = false;
    const read = async () => {
      try {
        const answer = await readBusinesses(asked);
        if (!isOver) {
          setData(answer);
        }
      } catch (error) {
        if (isOver) {
          return;
        }
        if (isSignedOut(error)) {
          expire();
        } else {
          setHasFailed(true);
        }
      }
    };
    setHasFailed(false);
    void read();
    return () => {
      isOver = true;
    };
  }, [asked, attempt]);

  const month = asked ?? data?.month;
  // The numbers of another month never stay under the name of this one.
  const shown = data !== null && data.month === month ? data : null;

  return (
    <main className="mx-auto grid max-w-[90rem] gap-6 p-4 rail:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Negocios</h1>
        {data !== null && month !== undefined && (
          <MonthPicker month={month} currentMonth={data.currentMonth} onMonth={setAsked} />
        )}
      </div>
      {hasFailed ? (
        <div className="grid justify-items-start gap-3" role="alert">
          <p>No se pudieron leer las cifras. Revisa el internet e intenta otra vez.</p>
          <Button
            type="button"
            onClick={() => {
              setAttempt(attempt + 1);
            }}
          >
            Intentar otra vez
          </Button>
        </div>
      ) : shown === null ? (
        <p role="status">Leyendo las cifras…</p>
      ) : shown.businesses.length === 0 ? (
        <p>Todavía no hay negocios.</p>
      ) : (
        <Numbers businesses={shown.businesses} />
      )}
    </main>
  );
}

interface MonthPickerProps {
  month: string;
  currentMonth: string;
  onMonth: (month: string) => void;
}

function MonthPicker({ month, currentMonth, onMonth }: MonthPickerProps) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Mes">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Mes anterior"
        onClick={() => {
          onMonth(monthAfter(month, -1));
        }}
      >
        <ChevronLeft aria-hidden />
      </Button>
      <p className="min-w-44 text-center font-bold first-letter:uppercase" aria-live="polite">
        {formatMonth(month)}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Mes siguiente"
        disabled={month >= currentMonth}
        onClick={() => {
          onMonth(monthAfter(month, 1));
        }}
      >
        <ChevronRight aria-hidden />
      </Button>
    </div>
  );
}

function Numbers({ businesses }: { businesses: BusinessMetrics[] }) {
  const total = totalOf(businesses);
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Pedidos gestionados por el agente" value={formatCount(total.orders.managed)}>
          {formatCount(total.orders.managedWithHelp)} con ayuda de una persona
        </Tile>
        <Tile label="Ventas de esos pedidos" value={formatPesos(total.sales)}>
          Ticket promedio: {formatAveragePesos(total.sales, total.orders.managed)}
        </Tile>
        <Tile label="Conversaciones" value={formatCount(total.conversations)}>
          {formatCount(total.conversationsWithStaff)} con una persona del restaurante
        </Tile>
        <Tile label="Mensajes enviados" value={formatCount(total.usage.messagesSent)}>
          {formatAverage(total.usage.messagesSent, total.orders.managed)} por pedido gestionado
        </Tile>
      </dl>
      <NumbersTable title="Pedidos" columns={ORDER_COLUMNS} businesses={businesses} total={total}>
        Gestionado: lo tomó el agente, llegó a la cocina y no se canceló ni se rechazó. «Con ayuda»
        son los gestionados en los que alguien del restaurante escribió antes del pedido. Cada uno
        cuenta en el mes en que se hizo y con su estado de hoy.
      </NumbersTable>
      <NumbersTable title="Consumo" columns={USAGE_COLUMNS} businesses={businesses} total={total}>
        Los tokens son los que leyó y escribió el modelo del agente, también cuando la respuesta no
        llegó al cliente. Los mensajes son los que WhatsApp aceptó.
      </NumbersTable>
    </>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <Card className="gap-1 px-4">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-extrabold tracking-tight">{value}</dd>
      <dd className="text-sm">{children}</dd>
    </Card>
  );
}

interface NumbersTableProps {
  title: string;
  columns: readonly Column[];
  businesses: BusinessMetrics[];
  total: Totals;
  /** What its numbers mean. */
  children: ReactNode;
}

function NumbersTable({ title, columns, businesses, total, children }: NumbersTableProps) {
  const id = `table-${title.toLowerCase()}`;
  const cells = (metrics: Totals) =>
    columns.map(({ label, value, isMain }) => (
      <td
        key={label}
        className={cn('px-3 py-3 text-right whitespace-nowrap', isMain && 'font-extrabold')}
      >
        {value(metrics)}
      </td>
    ));

  return (
    <section className="grid min-w-0 gap-2">
      <h2 id={id} className="text-lg font-bold">
        {title}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{children}</p>
      {/* On a phone it scrolls by itself, also with the keyboard; the name stays in sight. */}
      <div
        className="relative overflow-x-auto rounded-xl bg-card"
        role="region"
        aria-labelledby={id}
        tabIndex={0}
      >
        <table className="w-full text-sm" aria-labelledby={id}>
          <thead>
            <tr className="border-b">
              <th scope="col" className="sticky left-0 bg-card px-4 py-3 text-left">
                Negocio
              </th>
              {columns.map(({ label }) => (
                <th key={label} scope="col" className="px-3 py-3 text-right font-semibold">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {businesses.map((business) => (
              <tr key={business.restaurantId} className="border-b last:border-b-0">
                <th
                  scope="row"
                  className="sticky left-0 max-w-48 min-w-32 bg-card px-4 py-3 text-left font-semibold wrap-anywhere"
                >
                  {business.name}
                </th>
                {cells(business)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 font-bold">
              <th scope="row" className="sticky left-0 bg-card px-4 py-3 text-left">
                Total
              </th>
              {cells(total)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
