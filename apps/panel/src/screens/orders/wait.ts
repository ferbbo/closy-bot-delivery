import { useEffect, useState } from 'react';

import type { OrderCard } from './api.js';

const MINUTE_MS = 60_000;

/** From here on, the order has waited for long, and then for too long (D-171). */
export const SLOW_MINUTES = 15;
export const LATE_MINUTES = 25;

/** Past this, the minutes say nothing: it is an order of another moment. */
const SHOW_HOURS_FROM_MINUTES = 120;

export type Pace = 'calm' | 'slow' | 'late';

export interface Wait {
  amount: number;
  unit: 'min' | 'h';
  pace: Pace;
}

/** How long each order has waited since it was asked for, a little more each time it is drawn. */
export function useWaits(readAt: number): (card: OrderCard) => Wait {
  const [now, setNow] = useState(readAt);
  useEffect(() => {
    const update = () => {
      setNow(Date.now());
    };
    update();
    const repeat = window.setInterval(update, MINUTE_MS / 4);
    return () => {
      window.clearInterval(repeat);
    };
  }, [readAt]);
  return (card) => waitOf(card.waitedMs + Math.max(0, now - readAt));
}

function waitOf(ms: number): Wait {
  const minutes = Math.max(0, Math.floor(ms / MINUTE_MS));
  const pace = minutes >= LATE_MINUTES ? 'late' : minutes >= SLOW_MINUTES ? 'slow' : 'calm';
  return minutes >= SHOW_HOURS_FROM_MINUTES
    ? { amount: Math.floor(minutes / 60), unit: 'h', pace }
    : { amount: minutes, unit: 'min', pace };
}
