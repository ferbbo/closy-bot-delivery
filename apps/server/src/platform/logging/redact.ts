export const HIDDEN = '[oculto]';

/** Hiding shorter values would also hide ordinary words, so production does not accept them. */
export const MINIMUM_SECRET_LENGTH = 8;

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const IS_UUID = new RegExp(`^${UUID}$`, 'i');

// Between two digits there may be anything but letters: it hides some dates too, and that is fine.
// The identifiers go first in the pattern so that their digits are not taken for a phone.
const UUID_OR_PHONE = new RegExp(`\\b${UUID}\\b|\\+?\\d(?:[^\\p{L}\\p{N}]{0,3}\\d){7,}`, 'giu');

const URL_CREDENTIALS = /(\w:\/\/)[^\s/@]+@/g;

const TOKENS = [
  /\bBearer\s+\S+/gi,
  // Access tokens of Meta: each restaurant has its own, so they are not in the configuration.
  /\bEAA\w{10,}/g,
  // The message ids of Meta carry the phone of the customer in base64.
  /\bwamid\.\S+/g,
];

export type Redact = (text: string) => string;

/** Last line of defense for free text. What reaches it should already be free of customer data. */
export function createRedactor(secrets: readonly string[]): Redact {
  // The longest go first, in case one contains another.
  const known = secrets
    .filter((secret) => secret.length >= MINIMUM_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let result = text;
    for (const secret of known) {
      result = result.replaceAll(secret, HIDDEN);
    }
    result = result.replace(URL_CREDENTIALS, `$1${HIDDEN}@`);
    for (const token of TOKENS) {
      result = result.replace(token, HIDDEN);
    }
    return result.replace(UUID_OR_PHONE, (match) => (isUuid(match) ? match : maskPhone(match)));
  };
}

/** `+57 300 123 4567` becomes `***4567`. */
export function maskPhone(phone: string): string {
  return `***${phone.replace(/\D/g, '').slice(-4)}`;
}

export function isUuid(text: string): boolean {
  return IS_UUID.test(text);
}
