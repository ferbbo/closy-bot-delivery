import { useCallback, useEffect, useEffectEvent, useState } from 'react';

import { isSignedOut } from './http.js';

const RETRY_MS = 3_000;

export type Access<Session> =
  | { status: 'checking'; hasFailed: boolean }
  | { status: 'signed_out'; hasExpired: boolean }
  | { status: 'signed_in'; session: Session };

/** Who is using the page decides what it shows. The session survives closing it. */
export function useAccess<Session>(readSession: () => Promise<Session>) {
  const [access, setAccess] = useState<Access<Session>>({ status: 'checking', hasFailed: false });
  const isChecking = access.status === 'checking';
  const read = useEffectEvent(readSession);

  useEffect(() => {
    if (!isChecking) {
      return;
    }
    let isOver = false;
    let retry: number | undefined;
    const check = async () => {
      let next: Access<Session>;
      try {
        next = { status: 'signed_in', session: await read() };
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

  const onSignedIn = useCallback((session: Session) => {
    setAccess({ status: 'signed_in', session });
  }, []);
  const onSignedOut = useCallback((reason: 'left' | 'expired') => {
    setAccess({ status: 'signed_out', hasExpired: reason === 'expired' });
  }, []);
  return { access, onSignedIn, onSignedOut };
}
