import { describe, expect, it } from '@jest/globals';

import {
  type AnnouncedOrder,
  confirmedText,
  modifiedText,
  stoppedText,
  waitingText,
} from './order-messages.js';

const order = (changes: Partial<AnnouncedOrder> = {}): AnnouncedOrder => ({
  code: 'K382',
  total: 67_000,
  hold: null,
  paymentMethod: 'cash',
  payment: { status: 'pending' },
  ...changes,
});

describe('what the customer reads about an order', () => {
  it('F-06 that it is confirmed', () => {
    expect(confirmedText(order())).toBe('Tu pedido K382 quedó confirmado. Total: $67.000.');
  });

  it.each([
    [
      'large_order',
      'Recibimos tu pedido K382. Total: $67.000. Por su valor, el restaurante lo revisa antes de prepararlo. Te avisamos por aquí.',
    ],
    [
      'prepayment',
      'Recibimos tu pedido K382. Total: $67.000. El restaurante lo prepara cuando reciba el pago. Te avisamos por aquí.',
    ],
  ] as const)('F-05 that it waits, and for what: %s', (hold, text) => {
    expect(waitingText(order({ hold }))).toBe(text);
  });

  it('F-23 the new total, and that it still waits if it does', () => {
    expect(modifiedText(order())).toBe('Tu pedido K382 quedó actualizado. Total: $67.000.');
    expect(modifiedText(order({ hold: 'large_order' }))).toBe(
      'Tu pedido K382 quedó actualizado. Total: $67.000. Por su valor, el restaurante lo revisa antes de prepararlo. Te avisamos por aquí.',
    );
  });

  it('F-06 why the restaurant does not go on with it', () => {
    expect(stoppedText(order(), 'cancelled', 'Se acabó el pan')).toBe(
      'El restaurante canceló tu pedido K382.\nMotivo: Se acabó el pan',
    );
    expect(stoppedText(order(), 'rejected', 'Se acabó el pan')).toBe(
      'El restaurante no puede tomar tu pedido K382.\nMotivo: Se acabó el pan',
    );
  });

  it.each([
    ['a transfer', { paymentMethod: 'transfer' }],
    ['Nequi', { paymentMethod: 'nequi' }],
    ['cash, but with a receipt', { payment: { status: 'receipt_received', receiptMessageId: '' } }],
  ] as const)('F-07 what to do if it was already paid with %s', (_name, changes) => {
    expect(stoppedText(order(changes), 'cancelled', 'Se acabó el pan')).toBe(
      'El restaurante canceló tu pedido K382.\nMotivo: Se acabó el pan\nSi ya pagaste, responde a este mensaje para resolver la devolución.',
    );
  });
});
