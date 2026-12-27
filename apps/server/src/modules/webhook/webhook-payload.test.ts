import { describe, expect, it } from '@jest/globals';

import {
  deliveryStatus,
  inboundMessage,
  type Webhook,
} from '../../../test/support/meta/webhooks.js';
import { readWebhook } from './webhook-payload.js';

const FROM = '570000000001';
const AT = new Date('2026-12-31T22:00:00Z');

const readContent = (content: { type: string } & Record<string, unknown>) =>
  readWebhook(inboundMessage({ id: 'wamid.1', from: FROM, at: AT, content }))[0];

const valueOf = (webhook: Webhook): Record<string, unknown> => {
  const value = webhook.entry[0]?.changes[0]?.value;
  if (!value) {
    throw new Error('El webhook de prueba no trae cambios');
  }
  return value;
};

/** The same webhook with other fields in its only message. */
const readMessage = (fields: Record<string, unknown>) => {
  const webhook = inboundMessage({
    from: FROM,
    at: AT,
    content: { type: 'text', text: { body: 'Hola' }, ...fields },
  });
  return readWebhook(webhook)[0];
};

describe('what Meta sends', () => {
  it('brings a message with who wrote it, when and to which number', () => {
    const webhook = inboundMessage({
      id: 'wamid.1',
      from: FROM,
      at: AT,
      phoneNumberId: '1001',
      content: { type: 'text', text: { body: 'Hola' } },
    });

    expect(readWebhook(webhook)).toEqual([
      {
        phoneNumberId: '1001',
        messages: [
          {
            whatsappMessageId: 'wamid.1',
            phone: FROM,
            customerName: 'Cliente de prueba',
            sentAt: AT,
            content: { kind: 'text', text: 'Hola', whatsappMediaId: null },
          },
        ],
        statuses: [],
        skipped: [],
      },
    ]);
  });

  it.each([
    ['a voice note', { type: 'audio', audio: { id: 'media-1' } }, 'audio', null, 'media-1'],
    ['an image', { type: 'image', image: { id: 'media-2' } }, 'image', null, 'media-2'],
    [
      'an image with a caption',
      { type: 'image', image: { id: 'media-2', caption: 'Ya pagué' } },
      'image',
      'Ya pagué',
      'media-2',
    ],
    [
      'the button of a template',
      { type: 'button', button: { text: 'Sí', payload: 'yes' } },
      'text',
      'Sí',
      null,
    ],
    [
      'a reply button',
      { type: 'interactive', interactive: { button_reply: { id: 'yes', title: 'Sí' } } },
      'text',
      'Sí',
      null,
    ],
    [
      'an option of a list',
      { type: 'interactive', interactive: { list_reply: { id: '1', title: 'Combo' } } },
      'text',
      'Combo',
      null,
    ],
  ])('understands %s', (_case, content, kind, text, whatsappMediaId) => {
    expect(readContent(content)?.messages[0]?.content).toEqual({ kind, text, whatsappMediaId });
  });

  it.each([
    ['a location', { type: 'location', location: { latitude: 4.6, longitude: -74 } }],
    ['a sticker', { type: 'sticker', sticker: { id: 'media-3' } }],
    ['a document', { type: 'document', document: { id: 'media-4' } }],
    ['an edited message', { type: 'edit', edit: {} }],
    ['what WhatsApp cannot deliver', { type: 'unsupported', errors: [{ code: 131051 }] }],
    ['a type that does not exist yet', { type: 'hologram' }],
    ['a text without content', { type: 'text' }],
    ['a voice note without its file', { type: 'audio', audio: {} }],
    ['another interactive answer', { type: 'interactive', interactive: { nfm_reply: {} } }],
  ])('keeps %s as not supported, so that the customer gets an answer', (_case, content) => {
    expect(readContent(content)?.messages[0]?.content).toEqual({
      kind: 'unsupported',
      text: null,
      whatsappMediaId: null,
    });
  });

  it.each([
    ['a reaction', { type: 'reaction', reaction: { emoji: '👍', message_id: 'wamid.0' } }],
    ['a reaction not supported', { type: 'unsupported', unsupported: { type: 'reaction' } }],
    ['a deleted message', { type: 'revoke', revoke: {} }],
    ['a notice of WhatsApp', { type: 'system', system: { type: 'user_changed_number' } }],
  ])('skips %s: it asks for no answer', (_case, content) => {
    expect(readContent(content)).toMatchObject({ messages: [], skipped: ['not_a_request'] });
  });

  it('tells apart a customer whose phone WhatsApp hides', () => {
    expect(readMessage({ from: undefined, from_user_id: 'CO.123' })).toMatchObject({
      messages: [],
      skipped: ['missing_phone'],
    });
  });

  it.each([
    ['its id', { id: undefined }],
    ['a valid phone', { from: '+57 300' }],
    ['a valid time', { timestamp: 'ayer' }],
    ['its type', { type: undefined }],
  ])('cannot read a message without %s', (_case, fields) => {
    expect(readMessage(fields)).toMatchObject({ messages: [], skipped: ['invalid'] });
  });

  it('removes the null characters, which Postgres refuses', () => {
    expect(readMessage({ text: { body: 'Ho\u0000la' } })?.messages[0]?.content.text).toBe('Hola');
  });

  it('works without the name of the customer', () => {
    const webhook = inboundMessage({ from: FROM, at: AT, content: { type: 'sticker' } });
    delete valueOf(webhook).contacts;

    expect(readWebhook(webhook)[0]?.messages[0]?.customerName).toBeNull();
  });

  it.each(['sent', 'delivered', 'read'] as const)('brings the delivery status %s', (status) => {
    const webhook = deliveryStatus({ messageId: 'wamid.1', status, to: FROM, at: AT });

    expect(readWebhook(webhook)[0]?.statuses).toEqual([{ whatsappMessageId: 'wamid.1', status }]);
  });

  it.each([
    ['with the code of Meta', 131026, '131026'],
    ['without a code', undefined, null],
  ])('brings a failure %s', (_case, errorCode, expected) => {
    const webhook = deliveryStatus({
      messageId: 'wamid.1',
      status: 'failed',
      to: FROM,
      at: AT,
      ...(errorCode !== undefined && { errorCode }),
    });

    expect(readWebhook(webhook)[0]?.statuses).toEqual([
      { whatsappMessageId: 'wamid.1', status: 'failed', errorCode: expected },
    ]);
  });

  it('skips a delivery status that we do not keep', () => {
    const webhook = deliveryStatus({ messageId: 'wamid.1', status: 'sent', to: FROM, at: AT });
    valueOf(webhook).statuses = [{ id: 'wamid.1', status: 'played' }];

    expect(readWebhook(webhook)[0]).toMatchObject({ statuses: [], skipped: ['unknown_status'] });
  });

  it('reads everything that comes together, and one bad message does not hide the others', () => {
    const good = inboundMessage({ from: FROM, at: AT, content: { type: 'sticker' } });
    const value = valueOf(good);
    value.messages = ['?', ...(value.messages as unknown[])];
    const other = inboundMessage({
      from: FROM,
      at: AT,
      phoneNumberId: '1002',
      content: { type: 'sticker' },
    });

    const changes = readWebhook({ ...good, entry: [...good.entry, ...other.entry] });

    expect(changes.map(({ phoneNumberId }) => phoneNumberId)).toEqual(['1001', '1002']);
    expect(changes[0]).toMatchObject({ messages: [{ phone: FROM }], skipped: ['invalid'] });
  });

  it.each([
    ['another product of Meta', { object: 'page', entry: [] }],
    ['nothing', undefined],
    ['a list', []],
    [
      'another field',
      { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'flows', value: 1 }] }] },
    ],
    [
      'a change without its number',
      {
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ field: 'messages', value: {} }] }],
      },
    ],
  ])('finds nothing to do in %s', (_case, body) => {
    expect(readWebhook(body)).toEqual([]);
  });
});
