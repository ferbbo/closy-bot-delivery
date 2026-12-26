import { createHmac } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import { deliveryStatus, inboundMessage, signWebhook } from './webhooks.js';

const FROM = '570000000001';
const AT = new Date('2026-12-31T22:00:00Z');

describe('sample webhooks', () => {
  it('brings a text, with the number that received it and who wrote it', () => {
    const webhook = inboundMessage({
      id: 'wamid.1',
      from: FROM,
      at: AT,
      phoneNumberId: '1001',
      content: { type: 'text', text: { body: 'Hola' } },
    });

    expect(webhook).toMatchObject({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1001' },
                contacts: [{ wa_id: FROM }],
                messages: [
                  {
                    id: 'wamid.1',
                    from: FROM,
                    timestamp: '1798754400',
                    type: 'text',
                    text: { body: 'Hola' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
  });

  it('gives each message its own id', () => {
    const idOf = (webhook: ReturnType<typeof inboundMessage>) =>
      webhook.entry[0]?.changes[0]?.value.messages;
    const message = { from: FROM, at: AT, content: { type: 'text', text: { body: 'Hola' } } };

    expect(idOf(inboundMessage(message))).not.toEqual(idOf(inboundMessage(message)));
  });

  it('brings the delivery status of a message, with its error', () => {
    expect(
      deliveryStatus({
        messageId: 'wamid.1',
        status: 'failed',
        to: FROM,
        at: AT,
        errorCode: 131026,
      }),
    ).toMatchObject({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: 'wamid.1',
                    status: 'failed',
                    recipient_id: FROM,
                    timestamp: '1798754400',
                    errors: [{ code: 131026 }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
  });

  it('signs the exact bytes of the body', () => {
    const expected = createHmac('sha256', 'app-secret').update('{"a":"ñ"}').digest('hex');

    expect(signWebhook('{"a":"ñ"}', 'app-secret')).toBe(`sha256=${expected}`);
    expect(signWebhook('{"a": "ñ"}', 'app-secret')).not.toBe(`sha256=${expected}`);
  });
});
