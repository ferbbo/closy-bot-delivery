import { describe, expect, it } from '@jest/globals';

import { parseRestaurantFile } from './restaurant-file.js';

const file = {
  name: 'Hamburguesas La Prueba',
  whatsappNumber: '+57 300 000 0011',
  appId: '3001',
  messagingAccountId: '2001',
  openingHours: [
    { days: ['lunes', 'martes'], open: '11:00', close: '22:00' },
    { days: ['sábado', 'domingo'], open: '17:00', close: '01:00' },
  ],
  paymentMethods: ['cash', 'nequi'],
};

const parse = (content: unknown) => parseRestaurantFile(Buffer.from(JSON.stringify(content)));
const problemsOf = (changes: Record<string, unknown>) => {
  const result = parse({ ...file, ...changes });
  return result.ok ? [] : result.problems;
};

describe('parseRestaurantFile', () => {
  it('gives what is stored, with one window for each day', () => {
    expect(parse(file)).toEqual({
      ok: true,
      file: {
        name: 'Hamburguesas La Prueba',
        whatsappNumber: '573000000011',
        appId: '3001',
        messagingAccountId: '2001',
        openingHours: [
          { day: 1, open: '11:00', close: '22:00' },
          { day: 2, open: '11:00', close: '22:00' },
          { day: 6, open: '17:00', close: '01:00' },
          { day: 0, open: '17:00', close: '01:00' },
        ],
        paymentMethods: ['cash', 'nequi'],
        prepayment: 'never',
        policies: '',
        faqs: [],
      },
    });
  });

  it('accepts what may be left out', () => {
    const optional = {
      prepayment: 'transfer_only',
      policies: 'No hacemos devoluciones de bebidas.',
      faqs: [{ question: '¿Tienen parqueadero?', answer: 'Sí, frente al local.' }],
    };

    expect(parse({ ...file, ...optional })).toMatchObject({ ok: true, file: optional });
  });

  it.each([
    ['name', { name: ' ' }],
    ['whatsappNumber', { whatsappNumber: '300 000' }],
    ['whatsappNumber', { whatsappNumber: '573000000011x' }],
    ['appId', { appId: 'mi app' }],
    ['messagingAccountId', { messagingAccountId: '' }],
    ['openingHours', { openingHours: [] }],
    ['openingHours[0].days[0]', { openingHours: [{ ...file.openingHours[0], days: ['lun'] }] }],
    ['openingHours[0].days', { openingHours: [{ ...file.openingHours[0], days: [] }] }],
    ['openingHours[0].open', { openingHours: [{ ...file.openingHours[0], open: '9:00' }] }],
    ['paymentMethods', { paymentMethods: [] }],
    ['paymentMethods[0]', { paymentMethods: ['tarjeta'] }],
    [
      'openingHours[0].days',
      { openingHours: [{ ...file.openingHours[0], days: ['lunes', 'lunes'] }] },
    ],
    ['paymentMethods', { paymentMethods: ['cash', 'cash'] }],
    ['prepayment', { prepayment: 'siempre' }],
    ['faqs[0].answer', { faqs: [{ question: '¿Y?', answer: '' }] }],
  ])('says that %s is wrong with %j', (place, changes) => {
    const problems = problemsOf(changes);

    expect(problems.map((problem) => problem.split(': ')[0])).toEqual([place]);
  });

  it('refuses a name that it does not know, such as a token written where it does not go', () => {
    const problems = problemsOf({ token: 'EAAsecreto' });

    expect(problems).toHaveLength(1);
    expect(problems.join()).toContain('token');
    expect(problems.join()).not.toContain('EAAsecreto');
  });
});
