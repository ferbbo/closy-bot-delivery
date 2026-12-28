import type { AgentTurn, ThreadMessage } from '../agent.js';

/**
 * Whether the answer of the customer confirms the order as it is (F-04). Only `yes` is enough on
 * its own. With `unclear` the decider looks at it, and `no` is final: when in doubt, there is no
 * order.
 */
export type Answer = 'yes' | 'no' | 'unclear';

/** From here on, the decider is sure that an unclear answer is a yes (P-06). */
export const CONFIRMATION_THRESHOLD = 0.9;

export const CONFIRMATION_QUESTION =
  'El texto trae lo último que un restaurante le escribió a un cliente y lo que respondió el cliente, que ya leyó el resumen de su pedido con el total. ¿El cliente confirma el pedido tal como está, sin pedir ningún cambio, sin poner una condición y sin estar respondiendo a otra cosa?';

type Conversation = Pick<AgentTurn, 'messages' | 'history'>;

const anyOf = (...phrases: string[]) => `(?:${phrases.join('|')})`;

/** The person says that they confirm, and not that somebody else does. */
const CONFIRM = anyOf('confirmo', 'confirmado', 'confirmar', 'confirm(?:a|e)(?:lo|la)?');

/** All of them as `plain` leaves the text. */
const YES = anyOf(
  ...['si', 'sip', 'sisas', 'dale', 'listo', 'ok', 'okay', 'okey', 'perfecto', 'correcto'],
  ...['claro(?: que si)?', 'exacto', 'bueno', 'vale', 'va', 'hagale', 'hagamosle', 'adelante'],
  ...['afirmativo', 'de una(?: vez)?', '(?:asi )?esta (?:bien|perfecto)', '(?:asi|eso) es'],
  `(?:lo )?${CONFIRM}(?: (?:el|mi) pedido| pedido)?`,
);

/** They change nothing next to a yes. Whole phrases: «una más» is not «nada más». */
const NEUTRAL = anyOf(
  ...['(?:muchas |mil )?gracias', 'por favor', 'porfa(?:vor)?', 'muy amable', 'pues', 'todo'],
  ...['senor(?:a|ita)?', 'amig[oa]', 'parce', 'hola', 'buen[oa]s (?:dias|tardes|noches)'],
  ...['nada mas', '(?:eso )?no mas', 'solo eso', 'eso es todo', 'no hay problema'],
  'sin (?:ningun )?problemas?',
);

const ONLY_YES = new RegExp(`^(?:(?:${NEUTRAL}|${YES})(?: |$))+$`);
const NEUTRAL_PHRASES = new RegExp(`(?<= )${NEUTRAL}(?= )`, 'g');
const HAS_YES = new RegExp(`(?<= )${YES}(?= )`);
const HAS_CONFIRM = new RegExp(`(?<= )${CONFIRM}(?= )`);

/** Whoever says one of these wants something else, or not yet. */
const NOT_YET = new RegExp(
  `(?<= )${anyOf(
    ...['no', 'sin', 'pero', 'mejor', 'aunque', 'excepto', 'menos', 'tampoco', 'todavia', 'aun'],
    ...['tambien', 'ademas', 'en vez', 'solo si', 'espera(?:me|te)?', 'espere(?:me|n)?'],
    // «Cancelo en efectivo» is how one pays, and «cambio de 50» what they need back.
    ...['cancel(?!o )\\w+', 'cambi(?!o )\\w+', 'pon', 'pon(?:le|me|ga|gan)\\w*'],
    '(?:quit|agreg|anad|modific|corrig|corrij|elimin|remuev|reemplaz)\\w+',
  )}(?= )`,
);

/** «¿Te lo confirmo así?», and not «¿confirmas que quieres cancelarlo?». */
const ASKS_TO_CONFIRM =
  /^ (?:(?:entonces|listo|bien|y|o|te|me|lo|la|ya|quieres|deseas|que) )*confirm(?:o|a|as|amos|ar|e|es|emos)(?:lo|la)?(?: (?:el|tu|su|este|pedido|asi|ya|todo|entonces))* $/;

/** `summary` is the one that would be confirmed: the customer read it in an earlier turn. */
export function readAnswer({ messages, history }: Conversation, summary: string): Answer {
  const text = messages.join('\n');
  const said = plain(text);
  if (said.trim() === '' || NOT_YET.test(said.replace(NEUTRAL_PHRASES, ''))) {
    return 'no';
  }
  const last = lastOfRestaurant(history);
  const asked = whatWasAsked(last?.text ?? '', summary);
  // «Ok, gracias» may answer that there is parking, and not the summary of three messages ago.
  if (asked === 'something_else' && !HAS_CONFIRM.test(said)) {
    return 'no';
  }
  const isYes = !/[?¿]/.test(text) && ONLY_YES.test(said.slice(1)) && HAS_YES.test(said);
  return isYes && asked === 'to_confirm' ? 'yes' : 'unclear';
}

/** What the decider reads: alone, «sí» does not say to what. */
export function answerInContext({ messages, history }: Conversation): string {
  const last = lastOfRestaurant(history);
  return [
    `Restaurante: ${last?.text ?? '(nada)'}`,
    `Respuesta del cliente: ${messages.join('\n')}`,
  ].join('\n\n');
}

function lastOfRestaurant(history: AgentTurn['history']): ThreadMessage | undefined {
  return history.findLast(({ author }) => author !== 'customer');
}

/**
 * `to_confirm` if the only thing to answer is the summary, or whether to confirm the order. With
 * another question next to it, or a «¿confirmas?» that does not say what, nobody knows.
 */
function whatWasAsked(text: string, summary: string): 'to_confirm' | 'not_sure' | 'something_else' {
  const questions = (text.replaceAll(summary, ' ').match(/¿[^¿?]*\?|[^¿?.!\n]+\?/gu) ?? []).map(
    plain,
  );
  const toConfirm = questions.filter((question) => ASKS_TO_CONFIRM.test(question));
  const hasSummary = text.includes(summary);
  if (!hasSummary && toConfirm.length === 0) {
    return 'something_else';
  }
  const isAboutOrder = hasSummary || toConfirm.every((question) => question.includes(' pedido '));
  return isAboutOrder && toConfirm.length === questions.length ? 'to_confirm' : 'not_sure';
}

/**
 * Lower case, without accents, and only words, with one space around each one. Without the letters
 * that are repeated at the end of a word either: «siii».
 */
function plain(text: string): string {
  const words = text
    .replace(/[👍👌✅🆗]/gu, ' ok ')
    .replace(/[👎❌🚫]/gu, ' no ')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/(\p{L})\1+$/u, '$1'))
    .filter((word) => word !== '');
  return ` ${words.join(' ')} `;
}
