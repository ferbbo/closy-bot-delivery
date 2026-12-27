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

const NOT_IN_WORD = String.raw`(?<![\p{L}\d])`;
const WORD_ENDS = String.raw`(?![\p{L}\d])`;
const HALF_OF_DAY = String.raw`(?:[ap]\.?\s?m${WORD_ENDS}\.?|de la (?:mañana|madrugada|tarde|noche)|del mediod[ií]a)`;
const LINK_ENDS = String.raw`[^\s<>"'\x60)\]]`;
const DOMAINS = 'com|co|net|org|app|info|io|link|shop|store|site|online|xyz|dev|page|club|top|ly';
const NUMBER_WORD = String.raw`(?:cero|un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\p{L}+|veint\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|\p{L}+cient[oa]s|quinient[oa]s|mil|medi[oa]|cuarto)`;
/** «Un minuto» is how one asks to wait. */
const UNIT = String.raw`(?:mil|mill[oó]n(?:es)?|pesos?|lucas?|minutos|(?:de )?horas?|por ciento|por un[oa]|y media|en punto|${HALF_OF_DAY})`;

const ID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/giu;
const LINK = new RegExp(
  String.raw`(?:https?:\/\/|www\.)${LINK_ENDS}+|(?<![\p{L}\d.-])[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.(?:[a-z]{2,}\/${LINK_ENDS}*|(?:${DOMAINS})(?![\p{L}\d-]))`,
  'giu',
);
const PERCENTAGE = /(\d+(?:[.,]\d+)?)\s*(?:%|por ciento)/giu;
const CLOCK_TIME = new RegExp(
  String.raw`(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?(?!\d)(?:\s*(${HALF_OF_DAY}))?`,
  'giu',
);
const HOUR = new RegExp(String.raw`(?<![\d.,])(\d{1,2})\s*(${HALF_OF_DAY})`, 'giu');
const AT_HOUR = /(?<!\p{L})a las? (\d{1,2})(?![\d.,:]*\d|\s*(?:mil|k|lucas?)(?!\p{L}))/giu;
const MULTIPLE = new RegExp(
  String.raw`(?<!\d)(\d+(?:[.,]\d+)*)\s*(mill[oó]n(?:es)?|mil|k|lucas?)${WORD_ENDS}`,
  'giu',
);
const PHRASE = new RegExp(
  String.raw`${NOT_IN_WORD}${NUMBER_WORD}(?:\s+(?:y\s+)?${NUMBER_WORD})*(?:\s+${UNIT})+${WORD_ENDS}`,
  'giu',
);
const GROUP = /\d+(?:[.,\- ]\d+)*/gu;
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

/** Value by value: two numbers next to each other in a list are not one. */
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
    if (typeof value === 'string' || typeof value === 'number') {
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
  const take = (pattern: RegExp, tokenOf: (match: string[]) => Token) => {
    rest = rest.replace(pattern, (...match: string[]) => {
      found.push({ ...tokenOf(match), written: (match[0] ?? '').trim() });
      return ' | ';
    });
  };
  take(ID, () => ({ kind: 'unreadable', value: '' }));
  take(LINK, ([link = '']) => ({ kind: 'link', value: linkOf(link) }));
  take(PERCENTAGE, ([, amount = '']) => ({
    kind: 'percentage',
    value: amount.replace(',', '.'),
  }));
  take(CLOCK_TIME, ([, hour = '', minutes = '', half]) => timeOf(hour, minutes, half));
  take(HOUR, ([, hour = '', half]) => timeOf(hour, '0', half));
  // «A las 2 hamburguesas» is not a time, so it may also be a number.
  take(AT_HOUR, ([, hour = '']) => ({ ...timeOf(hour, '0'), number: plain(hour) }));
  take(MULTIPLE, ([, amount = '', unit = '']) => ({
    kind: 'number',
    value: multiply(amount, unit),
  }));
  take(PHRASE, ([phrase = '']) => ({
    kind: 'phrase',
    value: phrase.toLowerCase().replace(/\s+/gu, ' '),
  }));
  take(GROUP, ([group = '']) => ({
    kind: 'group',
    joined: plain(group),
    parts: (group.match(THOUSANDS) ?? []).map(plain),
  }));
  take(OTHER_DIGITS, () => ({ kind: 'unreadable', value: '' }));
  return found;
}

/** What does not say the half of the day is read as in a clock of 24 hours. */
function timeOf(hour: string, minutes: string, half?: string): Extract<Token, { kind: 'time' }> {
  const hours = Number(hour) % 24;
  const isAfternoon = half === undefined ? hours >= 12 : isPm(hours, half.toLowerCase());
  return {
    kind: 'time',
    minutes: (hours % 12) * 60 + (isAfternoon ? HALF_DAY : 0) + Number(minutes),
    isExact: half !== undefined || hours > 12 || hours === 0,
    number: null,
  };
}

function isPm(hours: number, half: string): boolean {
  if (half.endsWith('noche')) {
    // Twelve at night is the first hour of the day.
    return hours !== 12;
  }
  return half.startsWith('p') || half.endsWith('tarde') || half.startsWith('del');
}

function multiply(amount: string, unit: string): string {
  const isThousands = /^\d{1,3}(?:[.,]\d{3})+$/u.test(amount);
  const value = Number(isThousands ? plain(amount) : amount.replace(',', '.'));
  return Math.round(value * (/^mill/iu.test(unit) ? 1_000_000 : 1_000)).toString();
}

/** The digits alone, without the zeros at the start. */
function plain(digits: string): string {
  return digits.replace(/\D/gu, '').replace(/^0+(?=\d)/u, '');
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

/** The numbers of a list, from one and in order. */
function withoutListMarks(text: string): string {
  let next = 1;
  return text.replace(
    /^(\s*\*?)(\d{1,2})(?=[.)]\*?\s)/gmu,
    (mark: string, start: string, number: string) => {
      if (Number(number) !== next) {
        return mark;
      }
      next += 1;
      return start;
    },
  );
}
