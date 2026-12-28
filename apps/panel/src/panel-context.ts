import { createContext, useContext, useEffect, useEffectEvent } from 'react';

import type { LiveEvent, StaffView } from './api.js';

/** What every screen receives from the shell, which only shows them to who has a session. */
export interface Panel {
  staff: StaffView;
  api: PanelApi;
  live: PanelLive;
}

/** Paths go after `/api/panel/`. Without a session, the shell shows the sign-in by itself. */
export interface PanelApi {
  get: <T>(path: string) => Promise<T>;
  send: <T>(method: 'POST' | 'PUT', path: string, body?: unknown) => Promise<T>;
}

/** How `PanelApi` rejects. The status is null when there was no answer: it may be repeated. */
export class ApiError extends Error {
  constructor(
    readonly status: number | null,
    /** The JSON of the answer, such as an `OrderConflict` with a 409. */
    readonly body: unknown,
  ) {
    super(status === null ? 'La API no respondió' : `La API respondió ${status.toString()}`);
    this.name = 'ApiError';
  }
}

export interface PanelLive {
  /** Each subscriber gets a `resync` when it starts, so reading for the first time is no special case. */
  subscribe: (onEvent: (event: LiveEvent) => void) => () => void;
}

export const PanelContext = createContext<Panel | null>(null);

export function usePanel(): Panel {
  const panel = useContext(PanelContext);
  if (panel === null) {
    throw new Error('Esta pantalla está fuera del panel');
  }
  return panel;
}

/** On `resync`, read everything again. On an alert, at least what it points at. */
export function useLive(onEvent: (event: LiveEvent) => void): void {
  const { live } = usePanel();
  const notify = useEffectEvent(onEvent);
  useEffect(
    () =>
      live.subscribe((event) => {
        notify(event);
      }),
    [live],
  );
}
