import type { AgentTurn } from '../agent.js';

/**
 * Whether the answer of the customer confirms the order as it is (F-04). Only `yes` is enough on
 * its own. With `unclear` somebody else has to look at it, and `no` is final: when in doubt, there
 * is no order.
 */
export type Answer = 'yes' | 'no' | 'unclear';

/** From here on, the decider is sure that an unclear answer is a yes (P-06). */
export const CONFIRMATION_THRESHOLD = 0.9;

export const CONFIRMATION_QUESTION =
  'Un restaurante le mostró a un cliente el resumen de su pedido con el total, y le preguntó si lo confirma. El texto es lo que respondió el cliente. ¿Acepta el pedido tal como está, sin pedir ningún cambio ni poner una condición?';

const words = (list: string) => new Set(list.split(' '));

/** As `wordsOf` leaves them: without accents, and without the letters repeated at the end. */
const YES = words(
  'si sip sisas dale listo lista ok okay okey claro perfecto correcto exacto bueno vale va hagale hagamosle afirmativo adelante',
);

/** They change nothing when they go with a yes. */
const NEUTRAL = words(
  'a al asi con de el ese eso esta es la lo me mi muchas mucho por que todo toda una un y ya nada mas solo gracias favor bien pedido senor senora senorita amigo amiga parce pues hola buenas noches tardes',
);

/** Whoever says one of these wants something else, or not yet. */
const NOT_YET =
  /^(?:no|sin|pero|mejor|aunque|excepto|menos|tampoco|todavia|aun|tambien|ademas|vez|esper\w*|(?:quit|agreg|anad|cancel|modific|corrig|corrij|elimin|remuev|reemplaz)\w+|cambi(?!o$)\w*|pon|pon[gl]\w+|ponme\w*)$/;

/** Their words mean something else apart. */
const SAME_AS_YES = /\b(?:de una(?: vez)?|sin (?:ning[uú]n )?problemas?)\b/giu;

const THUMBS_UP = /[👍👌✅🆗]/gu;
const THUMBS_DOWN = /[👎❌🚫]/gu;

/** `summary` is the one that would be confirmed: the customer read it in an earlier turn. */
export function readAnswer(
  { messages, history }: Pick<AgentTurn, 'messages' | 'history'>,
  summary: string,
): Answer {
  const text = messages.join('\n');
  const said = wordsOf(text.replace(SAME_AS_YES, ' dale '));
  if (said.length === 0 || said.some((word) => NOT_YET.test(word)) || saysOnlyIf(said)) {
    return 'no';
  }
  const isExplicit = said.some(isConfirm);
  // «Ok, gracias» may answer that there is parking, and not the summary of three messages ago.
  if (!isExplicit && !wasAsked(history, summary)) {
    return 'no';
  }
  const isOnlyYes =
    !/[?¿]/.test(text) &&
    said.some((word) => YES.has(word) || isConfirm(word)) &&
    said.every((word) => YES.has(word) || NEUTRAL.has(word) || isConfirm(word));
  return isOnlyYes ? 'yes' : 'unclear';
}

/** If the last thing that the customer read was the summary, or the question again. */
function wasAsked(history: AgentTurn['history'], summary: string): boolean {
  const last = history.findLast(({ author }) => author !== 'customer');
  return last !== undefined && (last.text.includes(summary) || /confirm/i.test(last.text));
}

function isConfirm(word: string): boolean {
  return word.startsWith('confirm');
}

/** «Solo si…» is a condition, and «sí, solo eso» is not. */
function saysOnlyIf(said: string[]): boolean {
  return said.some((word, index) => word === 'solo' && said[index + 1] === 'si');
}

function wordsOf(text: string): string[] {
  return text
    .replace(THUMBS_UP, ' ok ')
    .replace(THUMBS_DOWN, ' no ')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/(\p{L})\1+$/u, '$1'))
    .filter((word) => word !== '');
}
