import { cn } from 'cn';
import { useEffect, useState } from 'react';

import { formatPesos } from '../../api.js';
import { Button } from '../../components/ui/button.js';
import { Card } from '../../components/ui/card.js';
import { PATHS } from '../../links.js';
import { ApiError, usePanel } from '../../panel-context.js';
import { useRoute } from '../../shell/use-route.js';
import { useLiveRead } from '../orders/use-live-read.js';
import type { MenuProductView } from './api.js';

/** No alert says that another tablet marked something. */
const REPEAT_MS = 15_000;

/** What is sold out. The bot stops offering it from its next answer (F-12). */
export function MenuScreen() {
  const { data: products, problem, reload } = useLiveRead<MenuProductView[]>('menu');
  const isCurrent = useRoute().path === PATHS.menu;

  useEffect(() => {
    if (!isCurrent) {
      return;
    }
    void reload();
    const repeat = window.setInterval(() => void reload(), REPEAT_MS);
    return () => {
      window.clearInterval(repeat);
    };
  }, [isCurrent, reload]);

  return (
    <div className="grid gap-4">
      <h1>Menú</h1>
      <p>Lo que marques agotado, el bot deja de ofrecerlo desde su siguiente respuesta.</p>
      {problem !== null && (
        <p className="font-semibold text-destructive" role="alert">
          No se pudo leer el menú. Sigue intentando solo.
        </p>
      )}
      {products?.length === 0 && <p>El menú está vacío.</p>}
      {products &&
        categoriesOf(products).map(({ category, items }) => (
          <section key={category} className="grid gap-3" aria-label={category}>
            <h2 className="border-b-3 border-foreground pb-1 text-xl font-bold">{category}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-3">
              {items.map((product) => (
                <Product key={product.id} product={product} onChange={reload} />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}

function Product({
  product,
  onChange,
}: {
  product: MenuProductView;
  onChange: () => Promise<void>;
}) {
  const { id, name, price, available, isOffered, modifierGroups } = product;
  const options = modifierGroups.flatMap(({ modifiers }) => modifiers);
  const soldOut = options.filter((option) => !option.available).length;
  return (
    <Card role="article" aria-label={name} className="gap-1 px-4 wrap-anywhere">
      <Availability
        path={`products/${id}`}
        name={name}
        price={price}
        available={available}
        onChange={onChange}
        isDish
      />
      {available && !isOffered && (
        <p className="font-semibold">
          El bot no lo ofrece: le faltan opciones obligatorias por estar agotadas.
        </p>
      )}
      {options.length > 0 && (
        <details>
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-primary">
            Opciones y adiciones ({options.length})
            {soldOut > 0 && ` · ${soldOut.toString()} ${soldOut === 1 ? 'agotada' : 'agotadas'}`}
          </summary>
          {modifierGroups.map((group) => (
            <div key={group.id} role="group" aria-label={group.name} className="grid gap-1 pb-3">
              <h4 className="text-muted-foreground">{group.name}</h4>
              {group.modifiers.map((modifier) => (
                <Availability
                  key={modifier.id}
                  path={`modifiers/${modifier.id}`}
                  name={modifier.name}
                  price={modifier.additionalPrice}
                  available={modifier.available}
                  onChange={onChange}
                />
              ))}
            </div>
          ))}
        </details>
      )}
    </Card>
  );
}

interface AvailabilityProps {
  path: string;
  name: string;
  price: number;
  available: boolean;
  onChange: () => Promise<void>;
  isDish?: boolean;
}

/** Each one waits only for itself: when the bread runs out, several are marked in a row. */
function Availability({
  path,
  name,
  price,
  available,
  onChange,
  isDish = false,
}: AvailabilityProps) {
  const { api } = usePanel();
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const set = async (next: boolean) => {
    setIsSending(true);
    setProblem(null);
    try {
      await api.send('PUT', `menu/${path}`, { available: next });
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.status === 404
          ? 'Ya no está en el menú.'
          : 'El panel no confirmó el cambio. Mira cómo quedó antes de intentar otra vez.',
      );
    } finally {
      await onChange();
      setIsSending(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className={cn(!available && 'font-semibold')}>
        {isDish ? <h3 className="text-xl font-bold">{name}</h3> : <p>{name}</p>}
        <p>
          {[
            ...(available ? [] : ['Agotado']),
            ...(isDish ? [formatPesos(price)] : price > 0 ? [`+ ${formatPesos(price)}`] : []),
          ].join(' · ')}
        </p>
      </div>
      <Button
        type="button"
        variant={available ? 'outline' : 'default'}
        disabled={isSending}
        aria-label={`${available ? 'Marcar agotado' : 'Volver a ofrecer'}: ${name}`}
        onClick={() => void set(!available)}
      >
        {available ? 'Marcar agotado' : 'Volver a ofrecer'}
      </Button>
      {problem !== null && (
        <p className="basis-full font-semibold text-destructive" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function categoriesOf(products: MenuProductView[]) {
  const itemsOf = new Map<string, MenuProductView[]>();
  for (const product of products) {
    itemsOf.set(product.category, [...(itemsOf.get(product.category) ?? []), product]);
  }
  return [...itemsOf].map(([category, items]) => ({ category, items }));
}
