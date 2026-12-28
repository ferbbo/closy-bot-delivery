import { useEffect, useSyncExternalStore } from 'react';

/** How many things wait in each screen, for the menu. Each screen says its own (D-172). */
const counts = new Map<string, number>();
const listeners = new Set<() => void>();

function set(path: string, count: number): void {
  if ((counts.get(path) ?? 0) === count) {
    return;
  }
  counts.set(path, count);
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The path is one of `PATHS`. It goes back to zero when the screen is no longer open. */
export function useTellCount(path: string, count: number): void {
  useEffect(() => {
    set(path, count);
  }, [path, count]);
  useEffect(
    () => () => {
      set(path, 0);
    },
    [path],
  );
}

export const useCount = (path: string): number =>
  useSyncExternalStore(subscribe, () => counts.get(path) ?? 0);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
