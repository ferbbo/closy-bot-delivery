import { z } from 'zod';

import type { DeliveryStatusUpdate } from '../outbox/outbox.js';

export interface InboundContent {
  kind: 'text' | 'audio' | 'image' | 'unsupported';
  text: string | null;
  whatsappMediaId: string | null;
}

export interface InboundMessage {
  whatsappMessageId: string;
  /** Digits with the country code, as `customers` keeps them. */
  phone: string;
  customerName: string | null;
  sentAt: Date;
  content: InboundContent;
}

export type SkipReason =
  /** Reactions, deleted messages and notices of WhatsApp: nobody waits for an answer. */
  | 'not_a_request'
  /** The customer has a username and Meta hides the phone (P-15). */
  | 'missing_phone'
  | 'unknown_status'
  | 'invalid';

/** What happened with one of our numbers. */
export interface NumberEvents {
  phoneNumberId: string;
  messages: InboundMessage[];
  statuses: DeliveryStatusUpdate[];
  /** One reason for each thing that is not processed. */
  skipped: SkipReason[];
}

export interface WebhookEvents {
  numbers: NumberEvents[];
  /** Pieces so different from what Meta documents that they do not even tell their number. */
  unreadable: number;
}

type Read<T> = { ok: true; value: T } | { ok: false; reason: SkipReason };

const NOT_REQUESTS = new Set(['reaction', 'revoke', 'system']);

// Postgres refuses the null character, and Meta would send the same message again for days.
const text = z.string().transform((value) => value.replaceAll('\u0000', ''));
// The ids of Meta: visible characters, and short enough for the unique index.
const id = z.string().regex(/^[!-~]{1,1000}$/);
const list = z
  .array(z.unknown())
  .nullish()
  .transform((items) => items ?? []);

const webhookSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.unknown()),
});

const entrySchema = z.object({ changes: z.array(z.unknown()) });

/** An app may subscribe to other fields of WhatsApp: none of them is for us. */
const fieldSchema = z.object({ field: z.string() });

const eventsSchema = z.object({
  value: z.object({
    metadata: z.object({ phone_number_id: id }),
    contacts: list,
    messages: list,
    statuses: list,
  }),
});

const contactSchema = z.object({ wa_id: id, profile: z.object({ name: text }) });

const messageSchema = z.object({
  id,
  from: z
    .string()
    .regex(/^[1-9]\d{6,14}$/)
    .optional(),
  timestamp: z.string().regex(/^\d{1,11}$/),
  type: z.string(),
  unsupported: z.object({ type: z.string() }).optional().catch(undefined),
});

/** Each type that the bot understands, and how to read it. Any other one is `unsupported`. */
const contentSchemas = new Map<string, z.ZodType<InboundContent>>(
  Object.entries({
    text: z.object({ text: z.object({ body: text }) }).transform((m) => written(m.text.body)),
    button: z.object({ button: z.object({ text }) }).transform((m) => written(m.button.text)),
    interactive: z
      .object({
        interactive: z.union([
          z.object({ button_reply: z.object({ title: text }) }).transform((i) => i.button_reply),
          z.object({ list_reply: z.object({ title: text }) }).transform((i) => i.list_reply),
        ]),
      })
      .transform((m) => written(m.interactive.title)),
    audio: z
      .object({ audio: z.object({ id }) })
      .transform((m) => ({ kind: 'audio', text: null, whatsappMediaId: m.audio.id })),
    image: z.object({ image: z.object({ id, caption: text.optional() }) }).transform((m) => ({
      kind: 'image',
      text: m.image.caption ?? null,
      whatsappMediaId: m.image.id,
    })),
  }),
);

const statusSchema = z.object({
  id,
  status: z.string(),
  errors: z
    .array(z.object({ code: z.number() }))
    .optional()
    .catch(undefined),
});

/**
 * Reads the body once its signature is checked. A piece that cannot be read does not stop the
 * others: refusing the webhook would only make Meta repeat it.
 */
export function readWebhook(body: unknown): WebhookEvents {
  const events: WebhookEvents = { numbers: [], unreadable: 0 };
  const webhook = webhookSchema.safeParse(body);
  if (!webhook.success) {
    return { ...events, unreadable: 1 };
  }
  for (const rawEntry of webhook.data.entry) {
    const entry = entrySchema.safeParse(rawEntry);
    if (!entry.success) {
      events.unreadable += 1;
      continue;
    }
    for (const change of entry.data.changes) {
      const kind = fieldSchema.safeParse(change);
      if (kind.success && kind.data.field !== 'messages') {
        continue;
      }
      const read = eventsSchema.safeParse(change);
      if (kind.success && read.success) {
        events.numbers.push(readNumber(read.data.value));
      } else {
        events.unreadable += 1;
      }
    }
  }
  return events;
}

function readNumber(value: z.infer<typeof eventsSchema>['value']): NumberEvents {
  const names = new Map(
    value.contacts.flatMap((contact) => {
      const result = contactSchema.safeParse(contact);
      return result.success ? [[result.data.wa_id, result.data.profile.name] as const] : [];
    }),
  );
  const messages = value.messages.map((message) => readMessage(message, names));
  const statuses = value.statuses.map(readStatus);
  return {
    phoneNumberId: value.metadata.phone_number_id,
    messages: messages.flatMap((read) => (read.ok ? [read.value] : [])),
    statuses: statuses.flatMap((read) => (read.ok ? [read.value] : [])),
    skipped: [...messages, ...statuses].flatMap((read) => (read.ok ? [] : [read.reason])),
  };
}

function readMessage(raw: unknown, names: ReadonlyMap<string, string>): Read<InboundMessage> {
  const result = messageSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, reason: 'invalid' };
  }
  const message = result.data;
  if (NOT_REQUESTS.has(message.type) || NOT_REQUESTS.has(message.unsupported?.type ?? '')) {
    return { ok: false, reason: 'not_a_request' };
  }
  if (message.from === undefined) {
    return { ok: false, reason: 'missing_phone' };
  }
  const content = contentSchemas.get(message.type)?.safeParse(raw);
  return {
    ok: true,
    value: {
      whatsappMessageId: message.id,
      phone: message.from,
      customerName: names.get(message.from) ?? null,
      sentAt: new Date(Number(message.timestamp) * 1_000),
      content: content?.data ?? { kind: 'unsupported', text: null, whatsappMediaId: null },
    },
  };
}

function readStatus(raw: unknown): Read<DeliveryStatusUpdate> {
  const result = statusSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, reason: 'invalid' };
  }
  const { id: whatsappMessageId, status, errors } = result.data;
  switch (status) {
    case 'sent':
    case 'delivered':
    case 'read':
      return { ok: true, value: { whatsappMessageId, status } };
    case 'failed':
      return {
        ok: true,
        value: { whatsappMessageId, status, errorCode: errors?.[0]?.code.toString() ?? null },
      };
    default:
      return { ok: false, reason: 'unknown_status' };
  }
}

function written(value: string): InboundContent {
  return { kind: 'text', text: value, whatsappMediaId: null };
}
