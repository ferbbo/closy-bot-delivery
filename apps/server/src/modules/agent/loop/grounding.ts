/**
 * Finds the figures and the links that nobody gave to the model (T-12). It compares values, not
 * texts: `8000` in a tool is `$8.000` or `8 mil` in the answer. It does not know what each one is
 * about: a price of another dish passes, and that is why the summary is written by the code.
 */

/** What an answer may say, from the results of the tools. */
interface Facts {
  /** Whole numbers, without separators. */
  numbers: Set<string>;
  /** Accounts and phones, also without separators. */
  sequences: Set<string>;
  percentages: Set<string>;
  /** Minutes since midnight. */
  times: Set<number>;
  /** Amounts and times written with words, such as «media hora». */
  phrases: Set<string>;
  links: Set<string>;
}

type Token =
  | { kind: 'link' | 'percentage' | 'phrase' | 'number' | 'unreadable'; value: string }
  /** Digits in groups: an account, a phone, an address, or several numbers together. */
  | { kind: 'group'; joined: string; parts: string[] }
  /** From one to twelve without saying the half of the day, it may be any of the two. */
  | { kind: 'time'; minutes: number; isExact: boolean; number: string | null };

type Found = Token & { written: string };

const WORD_STARTS = String.raw`(?<![\p{L}\d])`;
const WORD_ENDS = String.raw`(?![\p{L}\d])`;

const HOUR_WORDS = [
  'una',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
].concat(['diez', 'once', 'doce']);
/** «12 m.» is how noon is written here. */
const HALF_OF_DAY = String.raw`(?:[ap]\.?\s?m${WORD_ENDS}\.?|m\.|(?<=12\s?)m${WORD_ENDS}|de la (?:mañana|madrugada|tarde|noche)|del (?:mediod[ií]a|d[ií]a))`;
const HOUR_DIGITS = String.raw`(?:[01]?\d|2[0-4])(?!\d)`;
const TIME = String.raw`(${HOUR_DIGITS}(?::\d{2}){0,2}|(?:${HOUR_WORDS.join('|')})${WORD_ENDS})(?: y (media|cuarto)${WORD_ENDS})?`;
/** What comes after a number that is not an hour. */
const NO_HOUR = String.raw`(?![\d.,:]*\d|\s*(?:%|(?:mil|k|lucas?|min\p{L}*|por ?ciento|pesos?|d[ií]as|horas?)${WORD_ENDS}))`;

const SMALL_NUMBER =
  'cero|un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|medi[oa]|cuartos?|mil';
/** Nobody counts dishes with these: alone, they are a price or a time. */
const LARGE_NUMBER = String.raw`diez|once|doce|trece|catorce|quince|dieci\p{L}+|veint\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|\p{L}+cient[oa]s|quinient[oa]s`;
const NUMBER_WORDS = String.raw`(?:${SMALL_NUMBER}|${LARGE_NUMBER})(?:\s+(?:y\s+)?(?:${SMALL_NUMBER}|${LARGE_NUMBER}))*`;
/** «Un minuto» is how one asks to wait. */
const UNIT = String.raw`(?:mil|mill[oó]n(?:es)?|pesos?|lucas?|min|mins|minutos|(?:de )?hor(?:it)?as?|por ?ciento|(?:por|x) un[oa]|y media|en punto|${HALF_OF_DAY})`;

const LINK_CHARACTER = String.raw`[^\s<>"'\x60)\]“”«»‘’\p{Extended_Pictographic}]`;
/** In small or in capital letters, any ending is one. Like a name, only these. */
const KNOWN_ENDINGS = 'Com|Co|Net|Org|App|Info|Link|Shop|Store|Site|Online';

const ID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/giu;
/** «Listo.Te cuento» is not a link. */
const LINK = new RegExp(
  String.raw`(?:[A-Za-z][A-Za-z\d+]*:\/\/|[Ww]{3}\.)${LINK_CHARACTER}+|(?<![\p{L}\d.-])(?!p\.ej)[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.(?:[a-z]{2,}|[A-Z]{2,}|${KNOWN_ENDINGS})(?![\p{L}\d-])(?:\/${LINK_CHARACTER}*)?`,
  'gu',
);
const PERCENTAGE = /(\d+(?:[.,]\d+)?)\s*(?:%|por ?ciento)/giu;
/** «De 12 a 10 p. m.»: only the second one says its half of the day. */
const HOURS = new RegExp(
  String.raw`${WORD_STARTS}(?:de|desde|entre)(?: las?)? (?=\d)${TIME}(?:\s*(${HALF_OF_DAY}))? (?:a|hasta|y)(?: las?)? (?=\d)${TIME}(?:\s*(${HALF_OF_DAY})|${NO_HOUR})`,
  'giu',
);
const CLOCK_TIME = new RegExp(String.raw`(?<!\d)(${HOUR_DIGITS}:\d{2}(?::\d{2})?)(?!\d)`, 'giu');
const HOUR = new RegExp(String.raw`(?<![\p{L}\d.,:])${TIME}\s*(${HALF_OF_DAY})`, 'giu');
/** Always followed by an hour, also with words. */
const BEFORE_HOUR = 'desde|hasta|(?:a partir|a eso|antes|después) de';
/** With words, «a las dos» may be two dishes: only after a verb such as «cerramos» it is an hour. */
const AT_HOUR = new RegExp(
  String.raw`${WORD_STARTS}(?:(?:a|entre|y|${BEFORE_HOUR}) las? (?=\d)|(?:${BEFORE_HOUR}|(?<=(?:abr|cerr|cierr|lleg|atend|atiend)\p{L}* )a) las? |a las (?!dos|tres))${TIME}${NO_HOUR}`,
  'giu',
);
const MULTIPLE = new RegExp(
  String.raw`(?<!\d)(\d+(?:[.,]\d+)*)\s*(mill[oó]n(?:es)?|mil|k|lucas?)${WORD_ENDS}(?:\s+(\d{3})(?![\d.,]*\d))?`,
  'giu',
);
const PHRASE = new RegExp(
  [
    // «8 mil quinientos».
    String.raw`(?<!\d)\d+ mil ${NUMBER_WORDS}`,
    String.raw`${WORD_STARTS}(?!un min${WORD_ENDS})(?:${NUMBER_WORDS}(?:\s+${UNIT})+|hora y media|${LARGE_NUMBER})`,
    // «Te lo dejo en ocho».
    String.raw`(?<=${WORD_STARTS}(?:dejo|valen?|cuestan?|cobro|salen?)\s(?:en\s|a\s)?)(?!un)${NUMBER_WORDS}`,
  ]
    .map((form) => `(?:${form})${WORD_ENDS}`)
    .join('|'),
  'giu',
);
const GROUP = /\d+(?:(?:[.,\- ]|\)[ -]?| \()\d+)*/gu;
const THOUSANDS = /\d{1,3}(?:[.,]\d{3})+(?!\d)|\d+/gu;
/** Of other alphabets. Nothing of ours writes them. */
const OTHER_DIGITS = /[^\P{Nd}\d]+/gu;

/** From here on, digits are an account or a phone, that people write in groups. */
const SEQUENCE_LENGTH = 7;

/** In minutes. */
const HALF_DAY = 12 * 60;

/** What the text says and none of the sources does, as it is written. Each source is a tool result. */
export function ungroundedIn(text: string, sources: readonly string[]): string[] {
  const facts = factsOf(sources);
  const found = read(withoutListMarks(normalize(text)));
  return [
    ...new Set(found.filter((token) => !isGrounded(token, facts)).map(({ written }) => written)),
  ];
}

function factsOf(sources: readonly string[]): Facts {
  const facts: Facts = {
    numbers: new Set(),
    sequences: new Set(),
    percentages: new Set(),
    times: new Set(),
    phrases: new Set(),
    links: new Set(),
  };
  for (const text of sources.flatMap(textsOf)) {
    for (const token of read(normalize(text))) {
      addTo(facts, token);
    }
  }
  return facts;
}

/**
 * Value by value: two numbers next to each other in a list are not one. A bare zero is left out: it
 * is the least that can be chosen, never a price, which comes written as «$0» (D-126).
 */
function textsOf(source: string): string[] {
  let content: unknown;
  try {
    content = JSON.parse(source);
  } catch {
    return [source];
  }
  const texts: string[] = [];
  const pending = [content];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string' || (typeof value === 'number' && value !== 0)) {
      texts.push(value.toString());
    } else if (typeof value === 'object' && value !== null) {
      pending.push(...(Object.values(value) as unknown[]));
    }
  }
  return texts;
}

function addTo(facts: Facts, token: Token): void {
  switch (token.kind) {
    case 'link':
      facts.links.add(token.value);
      break;
    case 'percentage':
      facts.percentages.add(token.value);
      break;
    case 'phrase':
      facts.phrases.add(token.value);
      break;
    case 'number':
      facts.numbers.add(token.value);
      break;
    case 'group':
      token.parts.forEach((part) => facts.numbers.add(part));
      facts.sequences.add(token.joined);
      break;
    case 'time':
      facts.times.add(token.minutes);
      break;
    case 'unreadable':
      break;
  }
}

function isGrounded(token: Token, facts: Facts): boolean {
  switch (token.kind) {
    case 'link':
      return facts.links.has(token.value);
    case 'percentage':
      return facts.percentages.has(token.value);
    case 'phrase':
      return facts.phrases.has(token.value);
    case 'number':
      return facts.numbers.has(token.value);
    case 'group':
      return (
        (token.joined.length >= SEQUENCE_LENGTH &&
          (facts.sequences.has(token.joined) || facts.numbers.has(token.joined))) ||
        token.parts.every((part) => facts.numbers.has(part))
      );
    case 'time': {
      const { minutes, isExact, number } = token;
      return (
        facts.times.has(minutes) ||
        (!isExact && facts.times.has((minutes + HALF_DAY) % (2 * HALF_DAY))) ||
        (number !== null && facts.numbers.has(number))
      );
    }
    case 'unreadable':
      return false;
  }
}

/** Each kind takes its part of the text, so that the next ones do not read it again. */
function read(text: string): Found[] {
  const found: Found[] = [];
  let rest = text;
  const take = (pattern: RegExp, tokensOf: (match: string[]) => Token | Token[]) => {
    rest = rest.replace(pattern, (...match: string[]) => {
      const written = (match[0] ?? '').trim();
      found.push(...[tokensOf(match)].flat().map((token) => ({ ...token, written })));
      return ' | ';
    });
  };
  take(ID, () => ({ kind: 'unreadable', value: '' }));
  take(LINK, ([link = '']) => ({ kind: 'link', value: linkOf(link) }));
  take(PERCENTAGE, ([, amount = '']) => ({
    kind: 'percentage',
    value: amount.replace(',', '.'),
  }));
  take(HOURS, ([, from = '', fromPart, fromHalf, to = '', toPart, toHalf]) => {
    // Without a half, «de 2 a 4 personas» may also be two numbers.
    const canBeNumbers = fromHalf === undefined && toHalf === undefined;
    return [timeOf(from, fromPart, fromHalf), timeOf(to, toPart, toHalf)].map((time) =>
      canBeNumbers ? time : { ...time, number: null },
    );
  });
  take(HOUR, ([, hour = '', part, half]) => ({ ...timeOf(hour, part, half), number: null }));
  // «A las 2 hamburguesas» may also be a number.
  take(AT_HOUR, ([, hour = '', part]) => timeOf(hour, part));
  take(CLOCK_TIME, ([, hour = '']) => timeOf(hour));
  take(PHRASE, ([phrase = '']) => ({
    kind: 'phrase',
    value: phrase.toLowerCase().replace(/\s+/gu, ' '),
  }));
  take(MULTIPLE, ([, amount = '', unit = '', rest]) => ({
    kind: 'number',
    value: multiply(amount, unit, Number(rest ?? 0)),
  }));
  take(GROUP, ([group = '']) => ({
    kind: 'group',
    joined: withoutCountry(plain(group)),
    parts: (group.match(THOUSANDS) ?? []).map(plain),
  }));
  take(OTHER_DIGITS, () => ({ kind: 'unreadable', value: '' }));
  return found;
}

/** What does not say the half of the day is read as in a clock of 24 hours. */
function timeOf(written: string, part?: string, half?: string): Extract<Token, { kind: 'time' }> {
  const [hour = '', minutes] = written.split(':');
  const word = HOUR_WORDS.indexOf(hour.toLowerCase());
  const hours = word === -1 ? Number(hour) % 24 : word + 1;
  const fraction = part === undefined ? 0 : part.toLowerCase() === 'media' ? 30 : 15;
  const isAfternoon = half === undefined ? hours >= 12 : isPm(hours, half.toLowerCase());
  return {
    kind: 'time',
    minutes: (hours % 12) * 60 + (isAfternoon ? HALF_DAY : 0) + (Number(minutes ?? 0) || fraction),
    isExact: half !== undefined || hours > 12 || hours === 0,
    number: minutes === undefined && part === undefined ? hours.toString() : null,
  };
}

function isPm(hours: number, half: string): boolean {
  if (half.endsWith('noche')) {
    // Twelve at night is the first hour of the day.
    return hours !== 12;
  }
  if (half.startsWith('m') || half.startsWith('del d')) {
    return hours === 12;
  }
  return half.startsWith('p') || half.endsWith('tarde') || half.startsWith('del');
}

function multiply(amount: string, unit: string, rest: number): string {
  const isThousands = /^\d{1,3}(?:[.,]\d{3})+$/u.test(amount);
  const value = Number(isThousands ? plain(amount) : amount.replace(',', '.'));
  return (Math.round(value * (/^mill/iu.test(unit) ? 1_000_000 : 1_000)) + rest).toString();
}

/** The digits alone, without the zeros at the start. */
function plain(digits: string): string {
  return digits.replace(/\D/gu, '').replace(/^0+(?=\d)/u, '');
}

/** A cell phone of Colombia, with its country or without it. */
function withoutCountry(digits: string): string {
  return digits.replace(/^57(?=3\d{9}$)/u, '');
}

function linkOf(written: string): string {
  return written
    .toLowerCase()
    .replace(/^(?:https?:\/\/)?(?:www\.)?/u, '')
    .replace(/[.,;:!?…*_~/]+$/u, '');
}

/** One way to write each digit, without what is not seen between two of them. */
function normalize(text: string): string {
  return text
    .replace(/^(\s*\d)\ufe0f?\u20e3/gmu, '$1.')
    .replace(/[\p{Cf}\ufe0f\u20e3]/gu, '')
    .normalize('NFKC');
}

/** The numbers of a list, in order. Another list may start again. */
function withoutListMarks(text: string): string {
  let next = 1;
  return text.replace(
    /^(\s*\*?)(\d{1,2})(?=[.)]\*?\s|[.)-]\s?\p{L})/gmu,
    (mark: string, start: string, number: string) => {
      const position = Number(number);
      if (position !== next && position !== 1) {
        return mark;
      }
      next = position + 1;
      return start;
    },
  );
}
