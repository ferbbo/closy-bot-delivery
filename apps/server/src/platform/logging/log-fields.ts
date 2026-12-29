import { HIDDEN, isUuid, maskPhone, type Redact } from './redact.js';

/**
 * The only data a log may carry besides its message. There is no field for free text on purpose:
 * what the customer wrote never goes to the logs. A module that needs another one adds it here.
 */
const FIELD_KINDS = {
  restaurant_id: 'id',
  conversation_id: 'id',
  turn_id: 'id',
  order_id: 'id',
  customer_id: 'id',
  staff_user_id: 'id',
  /** Ours, never the id of Meta, which carries the phone of the customer. */
  message_id: 'id',
  outbox_message_id: 'id',
  /** The complete phone: the log masks it. */
  phone: 'phone',
  /** Short technical words, chosen by the code. They cannot carry spaces. */
  reason: 'code',
  status: 'code',
  provider: 'code',
  model: 'code',
  /** One of our tools: the model may invent another name, so check it first. */
  tool: 'code',
  /** One of the signals that the system watches, and what it measured. */
  signal: 'code',
  value: 'number',
  port: 'number',
  attempt: 'number',
  count: 'number',
  duration_ms: 'number',
  input_tokens: 'number',
  output_tokens: 'number',
} as const;

type FieldKinds = typeof FIELD_KINDS;
type FieldName = keyof FieldKinds;

export type LogFields = {
  [Name in FieldName]?: (FieldKinds[Name] extends 'number' ? number : string) | undefined;
};

/** From eight digits on, a number may be a phone. No duration or count gets there. */
const SMALLEST_PHONE = 10_000_000;

const CODE = /^[\w.:/-]{1,80}$/;

/** Checks the values again when they are written: types do not see what comes from outside. */
export function safeFields(fields: object, redact: Redact): Record<string, string | number> {
  const safe: Record<string, string | number> = {};
  let hidden = 0;
  for (const [name, value] of Object.entries(fields) as [string, unknown][]) {
    if (value === undefined) {
      continue;
    }
    if (isFieldName(name)) {
      safe[name] = safeValue(FIELD_KINDS[name], value, redact);
    } else {
      hidden += 1;
    }
  }
  return hidden === 0 ? safe : { ...safe, hidden_fields: hidden };
}

/** A technical word such as an error code, or the hidden mark if it does not look like one. */
export function safeCode(value: unknown, redact: Redact): string {
  return typeof value === 'string' && CODE.test(value) ? redact(value) : HIDDEN;
}

function isFieldName(name: string): name is FieldName {
  return Object.hasOwn(FIELD_KINDS, name);
}

function safeValue(kind: FieldKinds[FieldName], value: unknown, redact: Redact): string | number {
  switch (kind) {
    case 'id':
      return typeof value === 'string' && isUuid(value) ? value : HIDDEN;
    case 'phone':
      return typeof value === 'string' && /^\+?[\d\s().-]{8,}$/.test(value)
        ? maskPhone(value)
        : HIDDEN;
    case 'code':
      return safeCode(value, redact);
    case 'number':
      if (typeof value !== 'number') {
        return HIDDEN;
      }
      return Math.abs(value) < SMALLEST_PHONE ? value : maskPhone(value.toFixed());
  }
}
