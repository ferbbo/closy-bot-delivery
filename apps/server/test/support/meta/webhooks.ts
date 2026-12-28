import { createHmac } from 'node:crypto';

/** What Meta sends to the webhook, with invented data. */
export interface Webhook {
  object: 'whatsapp_business_account';
  entry: { id: string; changes: { field: 'messages'; value: Record<string, unknown> }[] }[];
}

export const PHONE_NUMBER_ID = '1001';

let messageCount = 0;

/** The content goes as Meta names it: `{ type: 'audio', audio: { id: 'media-1' } }`. */
export function inboundMessage({
  from,
  at,
  content,
  id = `wamid.IN_${(++messageCount).toString()}`,
  name = 'Cliente de prueba',
  phoneNumberId = PHONE_NUMBER_ID,
}: {
  from: string;
  at: Date;
  content: { type: string } & Record<string, unknown>;
  id?: string;
  /** The one that the customer wrote in their profile. */
  name?: string;
  phoneNumberId?: string;
}): Webhook {
  return webhook(phoneNumberId, {
    contacts: [{ profile: { name }, wa_id: from }],
    messages: [{ from, id, timestamp: inSeconds(at), ...content }],
  });
}

export function deliveryStatus({
  messageId,
  status,
  to,
  at,
  errorCode,
  phoneNumberId = PHONE_NUMBER_ID,
}: {
  messageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  to: string;
  at: Date;
  errorCode?: number;
  phoneNumberId?: string;
}): Webhook {
  return webhook(phoneNumberId, {
    statuses: [
      {
        id: messageId,
        status,
        recipient_id: to,
        timestamp: inSeconds(at),
        ...(errorCode !== undefined && { errors: [{ code: errorCode, title: 'Error de prueba' }] }),
      },
    ],
  });
}

/** The `X-Hub-Signature-256` header, for the exact text that is sent. */
export function signWebhook(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
}

function webhook(phoneNumberId: string, value: Record<string, unknown>): Webhook {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '2001',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '570000000000', phone_number_id: phoneNumberId },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

function inSeconds(date: Date): string {
  return Math.floor(date.getTime() / 1_000).toString();
}
