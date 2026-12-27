import { MESSAGE_TEXT_LIMIT } from '../../platform/config/limits.js';

/** What the bot says without the model. One place, so that the customer hears a single voice. */

export const DATA_NOTICE =
  'Antes de empezar: usamos tu nombre, tu teléfono y lo que nos escribas solo para atender tus pedidos.';

/** It never says that the money arrived, nor that the image is a receipt: nobody looked at it. */
export const RECEIPT_KEPT =
  'Recibí tu imagen. Si es el comprobante del pago, el restaurante lo va a revisar.';

export const IMAGE_MISSING = 'No pude abrir la imagen que enviaste. ¿Me la envías otra vez?';

export const UNREADABLE =
  'Solo puedo leer mensajes de texto y notas de voz. ¿Me lo escribes o me lo dices en una nota?';

export const VOICE_NOTE_NOT_UNDERSTOOD =
  'No entendí bien tu nota de voz. ¿Me la repites o me lo escribes?';

export const VOICE_NOTE_TOO_LONG =
  'Solo puedo oír notas de voz de hasta un minuto. ¿Me envías una más corta o me lo escribes?';

export const VOICE_NOTE_MISSING = 'No pude abrir tu nota de voz. ¿Me la envías otra vez?';

export const TOO_MUCH_TEXT =
  'Es mucho para leerlo de una sola vez. ¿Me cuentas en un mensaje más corto qué necesitas?';

export const ONLY_ORDERS = 'Te puedo ayudar con el menú y con tu pedido. ¿Qué te gustaría pedir?';

export const PERSON_TAKES_OVER =
  'Para ayudarte mejor, te va a atender una persona del restaurante por este mismo chat.';

const CLOSED = 'En este momento estamos cerrados y no estamos tomando pedidos.';

const DAY_MS = 24 * 60 * 60_000;
const TIME_ZONE = 'America/Bogota';
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE });
const weekday = new Intl.DateTimeFormat('es-CO', { timeZone: TIME_ZONE, weekday: 'long' });
const timeParts = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/** When it opens again comes from the hours of the restaurant. Null if they do not say. */
export function closedText(opensAt: Date | null, now: Date): string {
  return opensAt
    ? `${CLOSED} Abrimos ${dayText(opensAt, now)} a ${timeText(opensAt)}`
    : `${CLOSED} Escríbenos más tarde.`;
}

/**
 * The text, with the others before it in their order, as long as they fit in a message. The first
 * ones to be left out are the farthest from it (D-108).
 */
export function joinText(text: string, before: readonly string[]): string {
  return before.reduceRight((joined, part) => {
    const longer = joined === '' ? part : `${part}\n\n${joined}`;
    return longer.length <= MESSAGE_TEXT_LIMIT ? longer : joined;
  }, text);
}

function dayText(date: Date, now: Date): string {
  if (dayKey.format(date) === dayKey.format(now)) {
    return 'hoy';
  }
  return dayKey.format(date) === dayKey.format(new Date(now.getTime() + DAY_MS))
    ? 'mañana'
    : `el ${weekday.format(date)}`;
}

/** «las 6:30 p. m.». The parts are put together here: how each version of ICU does it changes. */
function timeText(date: Date): string {
  const parts = new Map(timeParts.formatToParts(date).map(({ type, value }) => [type, value]));
  const hour = parts.get('hour') ?? '';
  const half = parts.get('dayPeriod') === 'AM' ? 'a. m.' : 'p. m.';
  return `${hour === '1' ? 'la' : 'las'} ${hour}:${parts.get('minute') ?? ''} ${half}`;
}
