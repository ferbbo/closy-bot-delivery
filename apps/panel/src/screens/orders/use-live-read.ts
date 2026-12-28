import { useState, useSyncExternalStore } from 'react';

import { ApiError, useLive, usePanel } from '../../panel-context.js';

const RETRY_MS = 3_000;

export interface Reading<T> {
  /** The last one that worked: an order on the screen does not vanish because the Wi-Fi did. */
  data: T | null;
  /** When it was read, by the clock of the tablet: only good to know how long ago that was. */
  readAt: number;
  problem: 'not_found' | 'no_answer' | null;
}

/** What the API says at a path of the orders, read again with each alert about any of them. */
export function useLiveRead<T>(path: string): Reading<T> & { reload: () => Promise<void> } {
  const { api } = usePanel();
  const [reader] = useState(() => new Reader(() => api.get<T>(path)));
  const reading = useSyncExternalStore(reader.subscribe, reader.current);
  useLive((event) => {
    if (event.kind === 'resync' || 'orderId' in event.alert) {
      void reader.reload();
    }
  });
  return { ...reading, reload: reader.reload };
}

/** One reading at a time, so that an old answer never replaces a newer one. */
class Reader<T> {
  private reading: Reading<T> = { data: null, readAt: 0, problem: null };
  private running: Promise<void> | null = null;
  private next: Promise<void> | null = null;
  private retry: number | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly read: () => Promise<T>) {}

  readonly current = (): Reading<T> => this.reading;

  readonly subscribe = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
      if (this.listeners.size === 0) {
        window.clearTimeout(this.retry);
      }
    };
  };

  /** It ends when a reading that started after this call does. It never fails: it says so. */
  readonly reload = (): Promise<void> => {
    if (this.running) {
      this.next ??= this.running.then(() => {
        this.next = null;
        return this.reload();
      });
      return this.next;
    }
    this.running = this.readOnce().finally(() => {
      this.running = null;
    });
    return this.running;
  };

  private async readOnce(): Promise<void> {
    window.clearTimeout(this.retry);
    try {
      const data = await this.read();
      this.reading = { data, readAt: Date.now(), problem: null };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        this.reading = { data: null, readAt: Date.now(), problem: 'not_found' };
      } else {
        this.reading = { ...this.reading, problem: 'no_answer' };
        if (this.listeners.size > 0) {
          this.retry = window.setTimeout(() => void this.reload(), RETRY_MS);
        }
      }
    }
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}
