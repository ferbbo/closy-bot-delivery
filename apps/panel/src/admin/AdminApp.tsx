import { LogOut } from 'lucide-react';
import { useState } from 'react';

import { Mark } from '../shell/Mark.js';
import { SignIn } from '../shell/SignIn.js';
import { useAccess } from '../shell/use-access.js';
import { type AdminView, closeSession, openSession, readSession } from './api.js';
import { BusinessesScreen } from './BusinessesScreen.js';

/** What whoever operates the service sees. It shares the look of the panel, and nothing else. */
export function AdminApp() {
  const { access, onSignedIn, onSignedOut } = useAccess(readSession);

  switch (access.status) {
    case 'checking':
      return access.hasFailed ? (
        <main className="max-w-prose p-8">
          <p role="alert">
            La administración no responde. Sigue intentando sola; si tarda, revisa el internet.
          </p>
        </main>
      ) : null;
    case 'signed_out':
      return (
        <SignIn
          title="Entra a la administración"
          noAnswer="La administración no responde. Revisa el internet e intenta otra vez."
          hasExpired={access.hasExpired}
          send={openSession}
          onSignedIn={onSignedIn}
        />
      );
    case 'signed_in':
      return (
        <div className="min-h-dvh">
          <TopBar
            admin={access.session}
            onLeft={() => {
              onSignedOut('left');
            }}
          />
          <BusinessesScreen
            onExpired={() => {
              onSignedOut('expired');
            }}
          />
        </div>
      );
  }
}

function TopBar({ admin, onLeft }: { admin: AdminView; onLeft: () => void }) {
  const [isLeaving, setIsLeaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const leave = async () => {
    setIsLeaving(true);
    setHasFailed(false);
    try {
      await closeSession();
      onLeft();
    } catch {
      // Only the API can remove the cookie: saying that they left would be a lie.
      setHasFailed(true);
      setIsLeaving(false);
    }
  };

  return (
    <header className="flex flex-wrap items-center gap-x-3 bg-rail px-4 py-2 text-rail-foreground">
      <Mark className="size-9 flex-none" />
      <p className="flex-1 font-bold text-white">Administración</p>
      <p className="text-sm font-semibold wrap-anywhere">{admin.name}</p>
      <button
        type="button"
        className="inline-flex min-h-12 items-center gap-2 rounded-lg px-3 text-sm font-bold text-white hover:bg-white/10 disabled:opacity-50"
        disabled={isLeaving}
        onClick={() => void leave()}
      >
        <LogOut className="size-5" aria-hidden />
        Salir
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
