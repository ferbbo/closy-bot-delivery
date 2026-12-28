import { cn } from 'cn';
import { useEffect, useState } from 'react';

import type { StaffView } from '../api.js';
import { Button } from '../components/ui/button.js';
import { type Panel, PanelContext } from '../panel-context.js';
import { type Screen, SCREENS } from '../screens.js';
import { createPanelApi, signOut } from './http.js';
import { openLive } from './live.js';
import { ScreenBoundary } from './ScreenBoundary.js';
import { useRoute } from './use-route.js';

const screens: readonly Screen[] = SCREENS;

interface ShellProps {
  staff: StaffView;
  /** Also when the session ended by itself, which whoever is working has to be told. */
  onSignedOut: (reason: 'left' | 'expired') => void;
}

export function Shell({ staff, onSignedOut }: ShellProps) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [isLost, setIsLost] = useState(false);

  useEffect(() => {
    let isOpen = true;
    const api = createPanelApi(() => {
      // A late answer of a session that is over must not end the next one.
      if (isOpen) {
        onSignedOut('expired');
      }
    });
    const live = openLive({ checkSession: () => api.get('session'), onConnection: setIsLost });
    setPanel({ staff, api, live });
    return () => {
      isOpen = false;
      live.close();
    };
  }, [staff, onSignedOut]);

  return (
    panel && (
      <PanelContext value={panel}>
        <div className="flex min-h-dvh flex-col">
          <Header
            panel={panel}
            onLeft={() => {
              onSignedOut('left');
            }}
          />
          {isLost && (
            <p className="bg-call px-5 py-3 font-semibold" role="alert">
              El panel no está recibiendo lo nuevo: no aparece ni suena. Vuelve solo; si tarda,
              revisa el internet de esta tableta.
            </p>
          )}
          <Screens />
        </div>
      </PanelContext>
    )
  );
}

function Header({ panel, onLeft }: { panel: Panel; onLeft: () => void }) {
  const { staff } = panel;
  const [isLeaving, setIsLeaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const leave = async () => {
    setIsLeaving(true);
    setHasFailed(false);
    try {
      await signOut();
      onLeft();
    } catch {
      // Only the API can remove the cookie: saying that they left would be a lie.
      setHasFailed(true);
      setIsLeaving(false);
    }
  };

  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b bg-card px-5 py-2">
      <p className="mr-auto text-xl font-bold">{staff.restaurantName}</p>
      <p className="text-muted-foreground">{staff.name}</p>
      <Button type="button" variant="outline" disabled={isLeaving} onClick={() => void leave()}>
        Salir
      </Button>
      {hasFailed && (
        <p className="basis-full font-semibold text-destructive" role="alert">
          No se pudo salir. Revisa el internet e intenta otra vez.
        </p>
      )}
    </header>
  );
}

/**
 * All of them stay open, and only one is seen: a new order has to sound in the kitchen while
 * somebody writes to a customer (D-151).
 */
function Screens() {
  const route = useRoute();
  const current = screens.find(({ path }) => path === route.path) ?? SCREENS[0];

  return (
    // At the side, as wide as a thumb needs. With little width, on top: the work keeps all of it.
    <div className="grid flex-1 grid-cols-[13rem_minmax(0,1fr)] max-[52rem]:grid-cols-[minmax(0,1fr)] max-[52rem]:grid-rows-[auto_1fr]">
      <nav
        className="flex flex-col py-3 max-[52rem]:flex-row max-[52rem]:overflow-x-auto max-[52rem]:border-b max-[52rem]:py-0"
        aria-label="Pantallas"
      >
        {screens.map(({ path, label }) => (
          <a
            key={path}
            href={`#/${path}`}
            className={cn(
              'flex min-h-15 items-center px-5 focus-visible:-outline-offset-3',
              'max-[52rem]:flex-[1_0_auto] max-[52rem]:justify-center max-[52rem]:px-3.5',
              'max-[30rem]:px-2 max-[30rem]:text-sm',
              path === current.path && 'bg-primary font-bold text-primary-foreground',
            )}
            aria-current={path === current.path ? 'page' : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      <main className="p-5 max-[52rem]:p-4">
        {screens.map(({ path, Component }) => {
          const isCurrent = path === current.path;
          return (
            <section key={path} hidden={!isCurrent}>
              <ScreenBoundary>
                <Component id={isCurrent ? route.id : null} />
              </ScreenBoundary>
            </section>
          );
        })}
      </main>
    </div>
  );
}
