import { cn } from 'cn';
import { LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { StaffView } from '../api.js';
import { useCount } from '../nav-counts.js';
import { type Panel, PanelContext } from '../panel-context.js';
import { type Screen, SCREENS } from '../screens.js';
import { createPanelApi, signOut } from './http.js';
import { openLive } from './live.js';
import { Mark } from './Mark.js';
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
        <div className="flex min-h-dvh flex-col rail:h-dvh rail:flex-row">
          <Rail
            panel={panel}
            onLeft={() => {
              onSignedOut('left');
            }}
          />
          <div className="flex min-w-0 flex-1 flex-col rail:min-h-0">
            {isLost && (
              <p className="flex-none bg-call px-5 py-3 font-bold" role="alert">
                El panel no está recibiendo lo nuevo: no aparece ni suena. Vuelve solo; si tarda,
                revisa el internet de esta tableta.
              </p>
            )}
            <Screens />
          </div>
        </div>
      </PanelContext>
    )
  );
}

/** The menu and who is working. At the side, as wide as a thumb needs; on a phone, on top. */
function Rail({ panel, onLeft }: { panel: Panel; onLeft: () => void }) {
  const { staff } = panel;
  const current = useCurrentScreen();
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
    <header className="flex flex-none flex-wrap items-center gap-x-3 bg-rail text-rail-foreground max-rail:px-3 max-rail:pt-2 rail:w-31 rail:flex-col rail:flex-nowrap rail:overflow-y-auto rail:px-2 rail:py-4">
      <Mark className="size-9 flex-none rail:size-11" />
      <p className="min-w-0 flex-1 text-sm leading-tight font-bold wrap-anywhere text-white rail:mt-2 rail:mb-4 rail:flex-none rail:text-center">
        {staff.restaurantName}
      </p>
      <nav
        className="flex gap-1 max-rail:order-last max-rail:basis-full max-rail:overflow-x-auto max-rail:py-2 rail:mb-auto rail:w-full rail:flex-col"
        aria-label="Pantallas"
      >
        {screens.map((screen) => (
          <ScreenLink key={screen.path} screen={screen} isCurrent={screen === current} />
        ))}
      </nav>
      <p className="text-sm leading-tight font-semibold wrap-anywhere rail:mt-4 rail:text-center">
        {staff.name}
      </p>
      <button
        type="button"
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-3 text-sm font-bold text-white hover:bg-white/10 disabled:opacity-50"
        disabled={isLeaving}
        onClick={() => void leave()}
      >
        <LogOut className="size-5" aria-hidden />
        <span className="max-[30rem]:sr-only">Salir</span>
      </button>
      {hasFailed && (
        <p
          className="basis-full rounded-lg bg-white p-2 text-sm font-bold text-destructive"
          role="alert"
        >
          No se pudo salir. Revisa el internet e intenta otra vez.
        </p>
      )}
    </header>
  );
}

function ScreenLink({
  screen: { path, label, Icon },
  isCurrent,
}: {
  screen: Screen;
  isCurrent: boolean;
}) {
  const count = useCount(path);
  return (
    <a
      href={`#/${path}`}
      className={cn(
        'relative flex min-h-16 flex-[1_0_auto] flex-col items-center justify-center gap-1 rounded-xl px-1.5 text-sm leading-tight font-semibold hover:bg-white/10 max-rail:min-h-14 rail:flex-none',
        'max-[30rem]:text-[0.7rem]',
        isCurrent && 'bg-background font-bold text-rail hover:bg-background',
      )}
      aria-current={isCurrent ? 'page' : undefined}
    >
      <Icon className="size-6" aria-hidden />
      {label}
      {count > 0 && (
        // The floating buttons already say it with words.
        <span
          className="absolute top-1 left-[calc(50%+0.4rem)] min-w-5 rounded-full bg-call px-1 text-center text-xs leading-5 font-extrabold text-call-foreground"
          aria-hidden
        >
          {count}
        </span>
      )}
    </a>
  );
}

function useCurrentScreen(): Screen {
  const { path } = useRoute();
  return screens.find((screen) => screen.path === path) ?? SCREENS[0];
}

/**
 * All of them stay open, and only one is seen: a new order has to sound in the kitchen while
 * somebody writes to a customer (D-151).
 */
function Screens() {
  const { id } = useRoute();
  const current = useCurrentScreen();

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      {screens.map((screen) => {
        const { path, isFull, Component } = screen;
        const isCurrent = screen === current;
        return (
          <section
            key={path}
            hidden={!isCurrent}
            className={cn(
              'min-h-0 min-w-0 flex-1',
              isFull ? 'flex flex-col' : 'p-4 rail:overflow-y-auto rail:p-5',
            )}
          >
            <ScreenBoundary>
              <Component id={isCurrent ? id : null} />
            </ScreenBoundary>
          </section>
        );
      })}
    </main>
  );
}
