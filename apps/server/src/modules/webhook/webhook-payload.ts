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

type Read<T> = { ok: true; value: T } | { ok: false; reason: SkipReason };

const NOT_REQUESTS = new Set(['reaction', 'revoke', 'system']);

// Postgres refuses the null character, and Meta would send the same message again for days.
const text = z.string().transform((value) => value.replaceAll('\u0000', ''));
const id = z.string().min(1);

const webhookSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({ changes: z.array(z.unknown()) })),
});

const changeSchema = z.object({
  field: z.literal('messages'),
  value: z.object({
    metadata: z.object({ phone_number_id: id }),
    contacts: z.array(z.unknown()).default([]),
    messages: z.array(z.unknown()).default([]),
    statuses: z.array(z.unknown()).default([]),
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
const contentSchemas: Partial<Record<string, z.ZodType<InboundContent>>> = {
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
};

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
export function readWebhook(body: unknown): NumberEvents[] {
  const webhook = webhookSchema.safeParse(body);
  if (!webhook.success) {
    return [];
  }
  return webhook.data.entry
    .flatMap(({ changes }) => changes)
    .flatMap((change) => {
      const result = changeSchema.safeParse(change);
      return result.success ? [readChange(result.data.value)] : [];
    });
}

function readChange(value: z.infer<typeof changeSchema>['value']): NumberEvents {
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
  const content = contentSchemas[message.type]?.safeParse(raw);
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
