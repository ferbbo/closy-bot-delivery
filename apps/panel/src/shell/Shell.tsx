import { useEffect, useState } from 'react';

import type { StaffView } from '../api.js';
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
        <div className="shell">
          <Header
            panel={panel}
            onLeft={() => {
              onSignedOut('left');
            }}
          />
          {isLost && (
            <p className="lost" role="alert">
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
    <header className="header">
      <p className="restaurant">{staff.restaurantName}</p>
      <p className="who">{staff.name}</p>
      <button type="button" disabled={isLeaving} onClick={() => void leave()}>
        Salir
      </button>
      {hasFailed && (
        <p className="problem" role="alert">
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
    <>
      <nav className="menu" aria-label="Pantallas">
        {screens.map(({ path, label }) => (
          <a
            key={path}
            href={`#/${path}`}
            aria-current={path === current.path ? 'page' : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      <main>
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
    </>
  );
}
