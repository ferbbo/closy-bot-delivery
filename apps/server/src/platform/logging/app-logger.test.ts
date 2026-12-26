import { describe, expect, it } from '@jest/globals';
import { RuntimeException } from '@nestjs/core/internal';

import { FakeClock } from '../clock/fake-clock.js';
import { AppLogger, type LogFields } from './app-logger.js';
import { LogWriter } from './log-writer.js';
import { NestLogger } from './nest-logger.js';
import { SafeError } from './safe-error.js';

const TURN = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const CUSTOMER_TEXT = 'quiero dos hamburguesas para la calle de las flores';
const PHONE = '573001234567';
const SECRET = 'llave-muy-privada';

function setUp({ json = true, level = 'debug' as const } = {}) {
  const lines: string[] = [];
  const writer = new LogWriter({
    clock: new FakeClock('2026-12-31T22:00:00Z'),
    level,
    json,
    secrets: [SECRET.slice(0, 8), SECRET],
    write: (line) => lines.push(line),
  });
  return {
    logger: new AppLogger(writer),
    nest: new NestLogger(writer),
    output: () => lines.join(''),
    records: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe('structured logs', () => {
  it('writes one JSON line with its level, time, context and fields', () => {
    const { logger, output, records } = setUp();

    logger.for('Turns').info('Turno cerrado', {
      turn_id: TURN,
      conversation_id: TURN,
      order_id: TURN,
      duration_ms: 1_200,
      reason: 'lease_expired',
    });

    expect(output().endsWith('\n')).toBe(true);
    expect(records()).toEqual([
      {
        time: '2026-12-31T22:00:00.000Z',
        level: 'info',
        context: 'Turns',
        message: 'Turno cerrado',
        turn_id: TURN,
        conversation_id: TURN,
        order_id: TURN,
        duration_ms: 1_200,
        reason: 'lease_expired',
      },
    ]);
  });

  it('keeps a duration with decimals as it is', () => {
    const { logger, records } = setUp();

    logger.info('Turno cerrado', { duration_ms: 1234.567890123 });

    expect(records()[0]).toMatchObject({ duration_ms: 1234.567890123 });
  });

  it('writes a readable line in local', () => {
    const { logger, output } = setUp({ json: false });

    logger.for('Turns').warn('Turno lento', { duration_ms: 1_200 });

    expect(output()).toBe('2026-12-31T22:00:00.000Z WARN [Turns] Turno lento duration_ms=1200\n');
  });

  it('writes only the configured level and the more severe ones', () => {
    const lines: string[] = [];
    const logger = new AppLogger(
      new LogWriter({
        clock: new FakeClock('2026-12-31T22:00:00Z'),
        level: 'warn',
        json: true,
        secrets: [],
        write: (line) => lines.push(line),
      }),
    );

    logger.debug('uno');
    logger.info('dos');
    logger.warn('tres');
    logger.error('cuatro');

    expect(lines.map((line) => (JSON.parse(line) as { level: string }).level)).toEqual([
      'warn',
      'error',
    ]);
  });
});

describe('T-32: logs carry no customer text, complete phones or secrets', () => {
  it('only accepts messages written in the code', () => {
    const { logger } = setUp();
    const text: string = CUSTOMER_TEXT;

    // The compiler is what is under test here: `pnpm typecheck` fails if one of these is accepted.
    // @ts-expect-error a variable may carry what the customer wrote
    logger.info(text);
    // @ts-expect-error so may an interpolated message
    logger.info(`Llegó ${text}`);
    const isAudio = text === '';
    // @ts-expect-error a template in one branch is still a template
    logger.info(isAudio ? 'Audio recibido' : `Texto recibido: ${text}`);
    logger.info(isAudio ? 'Audio recibido' : 'Texto recibido');
    const notices = { known: 'Texto recibido', unknown: `Texto: ${text}` } as const;
    // @ts-expect-error neither does a list of messages hide it
    logger.info(notices[isAudio ? 'known' : 'unknown']);
    // @ts-expect-error the logs do show the message of this error
    new SafeError(`Falló ${text}`);
    // @ts-expect-error a field that is not on the list
    logger.info('Llegó un mensaje', { text });
  });

  it('drops the fields that are not on the list, and says how many', () => {
    const { logger, output, records } = setUp();

    logger.info('Llegó un mensaje', { turn_id: TURN, text: CUSTOMER_TEXT } as LogFields);

    expect(output()).not.toContain(CUSTOMER_TEXT);
    expect(records()[0]).toMatchObject({ turn_id: TURN, hidden_fields: 1 });
  });

  it.each([
    ['an identifier', { turn_id: CUSTOMER_TEXT }],
    ['a code', { reason: CUSTOMER_TEXT }],
    ['a number', { attempt: CUSTOMER_TEXT as unknown as number }],
    ['a phone', { phone: CUSTOMER_TEXT }],
    ['a nested value', { reason: { text: CUSTOMER_TEXT } as unknown as string }],
  ])('hides text that arrives in the place of %s', (_name, fields) => {
    const { logger, output } = setUp();

    logger.info('Llegó un mensaje', fields);

    expect(output()).toContain('[oculto]');
    expect(output()).not.toContain('hamburguesas');
  });

  it('masks phones, wherever they come', () => {
    const { logger, nest, output } = setUp();

    logger.info('Llegó un mensaje', { phone: `+${PHONE}` });
    logger.info('Llegó un mensaje', { reason: PHONE, attempt: Number(PHONE) });
    nest.log(`Cliente +57 300 123-4567 y (300) 123 4567`);

    expect(output()).toContain('***4567');
    expect(output().replaceAll(/\D/g, '')).not.toContain('3001234');
    expect(output()).not.toMatch(/300.{0,3}123/);
  });

  it.each([
    '300_123_4567',
    '300/123/4567',
    '300:123:4567',
    '300 - 123 - 4567',
    '300–123–4567',
    '300,123,4567',
    '300   123   4567',
    '300\u200b123\u200b4567',
  ])('masks the phone %s', (phone) => {
    const { logger, nest, output } = setUp();

    logger.info('Llegó un mensaje', { reason: phone });
    nest.log(`Cliente ${phone}`);

    expect(output()).toMatch(/\*\*\*4567|\[oculto\]/);
    expect(output()).not.toMatch(/300.{0,3}123/);
  });

  it('hides a context that is not the name of a class', () => {
    const { logger, output } = setUp();

    logger.for(CUSTOMER_TEXT).info('Llegó un mensaje');

    expect(output()).not.toContain('hamburguesas');
  });

  it('writes the log even if the error cannot be read', () => {
    const { logger, output, records } = setUp();
    const hostile = Object.defineProperty(new Error('Falló'), 'code', {
      get: () => {
        throw new Error(CUSTOMER_TEXT);
      },
    });

    logger.error('No se guardó el mensaje', {}, hostile);

    expect(records()[0]).toMatchObject({ message: 'No se guardó el mensaje' });
    expect(output()).not.toContain('hamburguesas');
  });

  it('hides the message ids of Meta, which carry the phone in base64', () => {
    const { logger, nest, output } = setUp();
    const metaId = `wamid.${Buffer.from(PHONE).toString('base64')}`;

    logger.info('Mensaje enviado', { reason: metaId });
    nest.warn(`Falló ${metaId}`);

    expect(output()).not.toContain(metaId);
  });

  it('hides secrets: the configured ones, tokens and the password of a connection', () => {
    const { logger, nest, output } = setUp();

    logger.info('Proveedor listo', { provider: SECRET });
    nest.log(`Clave ${SECRET}`);
    nest.log('Authorization: Bearer abc.def-123');
    nest.log('Token EAAGm0PX4ZCpsBAKZCtoken123');
    nest.log('Base postgresql://closy_app:hunter2@db.internal:5432/closy');

    for (const secret of [SECRET, 'abc.def-123', 'EAAGm0PX4ZCpsBAKZCtoken123', 'hunter2']) {
      expect(output()).not.toContain(secret);
    }
    expect(output()).not.toContain(SECRET.slice(8));
    expect(output()).toContain('db.internal');
  });

  it('says where an error happened and its code, but not its message', () => {
    const { logger, output, records } = setUp();
    const cause = Object.assign(new Error(`Key (phone)=(${PHONE}) exists`), { code: '23505' });
    const error = Object.assign(new TypeError(`Bad row: ${CUSTOMER_TEXT}`, { cause }), {
      code: 'P2002',
      detail: CUSTOMER_TEXT,
    });

    logger.error('No se guardó el mensaje', { turn_id: TURN }, error);

    expect(output()).not.toContain('hamburguesas');
    expect(output()).not.toContain(PHONE);
    expect(records()[0]).toMatchObject({
      message: 'No se guardó el mensaje',
      turn_id: TURN,
      error: { name: 'TypeError', code: 'P2002', cause: { name: 'Error', code: '23505' } },
    });
    expect(output()).toContain('app-logger.test');
  });

  it('hides a message that pretends to be part of the stack', () => {
    const { logger, output } = setUp();
    const frame = `    at ${CUSTOMER_TEXT} (file:///app/dist/x.js:1:2)`;

    logger.error('Falló', {}, new Error(`Hola\n${frame}`));
    const renamed = new Error(`Hola\n${frame}`);
    renamed.message = 'otro';
    logger.error('Falló', {}, renamed);
    const emptied = new Error(`Hola\n${frame}`);
    emptied.message = '';
    logger.error('Falló', {}, emptied);

    expect(output()).not.toContain('hamburguesas');
  });

  it('says where an error without a message happened', () => {
    const { logger, output } = setUp();

    logger.error('Falló', {}, new Error());

    expect(output()).toContain('app-logger.test');
  });

  it('keeps the message of the errors that carry no data', () => {
    const { logger, records } = setUp();

    logger.error('No arrancó', {}, new SafeError('Falta DATABASE_URL'));
    logger.error('No arrancó', {}, new RuntimeException("Nest can't resolve dependencies"));

    expect(records().map((record) => record.error)).toMatchObject([
      { message: 'Falta DATABASE_URL' },
      { message: "Nest can't resolve dependencies" },
    ]);
  });

  it('does not print a thrown value that is not an error', () => {
    const { logger, output, records } = setUp();

    logger.error('Falló', {}, CUSTOMER_TEXT);

    expect(output()).not.toContain('hamburguesas');
    expect(records()[0]).toMatchObject({ error: { name: 'string' } });
  });

  it.each([true, false])('protects what the framework logs on its own (json: %s)', (json) => {
    const { nest, output } = setUp({ json });

    nest.error(new Error(CUSTOMER_TEXT), 'ExceptionsHandler');
    nest.error(CUSTOMER_TEXT, 'ExceptionsHandler');
    nest.fatal(CUSTOMER_TEXT);
    nest.error('Falló', `Error: ${CUSTOMER_TEXT}\n    at x`, 'Router');
    nest.warn({ body: CUSTOMER_TEXT }, 'Router');
    nest.log('Falló', CUSTOMER_TEXT);

    expect(output()).toContain('ExceptionsHandler');
    expect(output()).not.toContain('hamburguesas');
  });

  it('keeps each record on its own line', () => {
    const { nest, output } = setUp({ json: false });

    nest.log('uno\n2026-12-31T22:00:00.000Z ERROR falso');

    expect(output().trimEnd().split('\n')).toHaveLength(1);
  });
});
