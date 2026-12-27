import { z } from 'zod';

import type { RestaurantContext } from '../../../platform/database/database.js';
import { SafeError } from '../../../platform/logging/safe-error.js';
import { formatPesos } from '../../../platform/text/pesos.js';
import type { Catalog, OpeningWindow } from '../../catalog/catalog.js';
import { PAYMENT_METHOD_NAMES } from './tool-views.js';

/** How `restaurants.faqs` is stored. */
const faqsSchema = z.array(z.object({ question: z.string(), answer: z.string() }));

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const TIME_ZONE = 'America/Bogota';
const weekday = new Intl.DateTimeFormat('es-CO', { timeZone: TIME_ZONE, weekday: 'long' });
const timeOfDay = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** What a customer may ask about the restaurant, as it is now in the database. */
export async function readBusinessInfo(
  context: RestaurantContext,
  catalog: Catalog,
  now: Date,
): Promise<object> {
  const { paymentMethods, policies, faqs } = await context.tx.restaurant.findUniqueOrThrow({
    where: { id: context.restaurantId },
    select: { paymentMethods: true, policies: true, faqs: true },
  });
  const questions = faqsSchema.safeParse(faqs);
  if (!questions.success) {
    throw new SafeError('Las preguntas frecuentes guardadas del restaurante no son válidas');
  }
  const { windows, status } = await catalog.getOpeningHours(context);
  const zones = await catalog.listDeliveryZones(context);
  return {
    now: momentText(now),
    openNow: status.open,
    ...(!status.open && status.opensAt && { opensAt: momentText(status.opensAt) }),
    hours: hoursView(windows),
    zones: zones.map(({ name, neighborhoods, fee }) => ({
      name,
      neighborhoods,
      fee: formatPesos(fee),
    })),
    paymentMethods: paymentMethods.map((method) => PAYMENT_METHOD_NAMES[method]),
    ...(policies !== '' && { policies }),
    ...(questions.data.length > 0 && { faqs: questions.data }),
  };
}

/** The days with the same hours go together, from Monday. */
function hoursView(windows: OpeningWindow[]): object[] {
  const byHours = new Map<string, { days: string[]; opens: string; closes: string }>();
  const fromMonday = [...windows].sort(
    (one, other) =>
      ((one.day + 6) % 7) - ((other.day + 6) % 7) || one.open.localeCompare(other.open),
  );
  for (const { day, open, close } of fromMonday) {
    const key = `${open}-${close}`;
    const same = byHours.get(key) ?? { days: [], opens: timeText(open), closes: timeText(close) };
    same.days.push(DAY_NAMES[day] ?? '');
    byHours.set(key, same);
  }
  return [...byHours.values()];
}

function momentText(date: Date): string {
  return `${weekday.format(date)}, ${timeText(timeOfDay.format(date))}`;
}

/** «18:30» is «6:30 p. m.». */
function timeText(time: string): string {
  const hour = Number(time.slice(0, 2));
  return `${(hour % 12 || 12).toString()}:${time.slice(3)} ${hour < 12 ? 'a. m.' : 'p. m.'}`;
}
