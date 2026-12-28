import { useCallback, useEffect, useState } from 'react';

import type { StaffView } from './api.js';
import { callApi, isSignedOut } from './shell/http.js';
import { Shell } from './shell/Shell.js';
import { SignIn } from './shell/SignIn.js';

const RETRY_MS = 3_000;

type Access =
  | { status: 'checking'; hasFailed: boolean }
  | { status: 'signed_out'; hasExpired: boolean }
  | { status: 'signed_in'; staff: StaffView };

/** Who is using the tablet decides what it shows. The session survives closing the page. */
export function App() {
  const [access, setAccess] = useState<Access>({ status: 'checking', hasFailed: false });
  const isChecking = access.status === 'checking';

  useEffect(() => {
    if (!isChecking) {
      return;
    }
    let isOver = false;
    let retry: number | undefined;
    const check = async () => {
      let next: Access;
      try {
        next = { status: 'signed_in', staff: (await callApi('GET', 'session')) as StaffView };
      } catch (error) {
        next = isSignedOut(error)
          ? { status: 'signed_out', hasExpired: false }
          : { status: 'checking', hasFailed: true };
      }
      if (isOver) {
        return;
      }
      setAccess(next);
      if (next.status === 'checking') {
        retry = window.setTimeout(() => void check(), RETRY_MS);
      }
    };
    void check();
    return () => {
      isOver = true;
      window.clearTimeout(retry);
    };
  }, [isChecking]);

  const onSignedOut = useCallback((reason: 'left' | 'expired') => {
    setAccess({ status: 'signed_out', hasExpired: reason === 'expired' });
  }, []);

  switch (access.status) {
    case 'checking':
      return access.hasFailed ? (
        <main className="grid max-w-prose justify-items-start gap-4 p-8">
          <p role="alert">
            El panel no responde. Sigue intentando solo; si tarda, revisa el internet de esta
            tableta.
          </p>
        </main>
      ) : null;
    case 'signed_out':
      return (
        <SignIn
          hasExpired={access.hasExpired}
          onSignedIn={(staff) => {
            setAccess({ status: 'signed_in', staff });
          }}
        />
      );
    case 'signed_in':
      return <Shell staff={access.staff} onSignedOut={onSignedOut} />;
  }
}
