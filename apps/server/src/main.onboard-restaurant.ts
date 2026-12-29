import { readFile } from 'node:fs/promises';

import { PostgresCatalog } from './modules/catalog/postgres-catalog.js';
import { parseRestaurantFile, type RestaurantFile } from './onboarding/restaurant-file.js';
import {
  type MetaStep,
  type Missing,
  type OnboardingProblem,
  RestaurantOnboarding,
} from './onboarding/restaurant-onboarding.js';
import { SystemClock } from './platform/clock/clock.js';
import type { ExternalFailure } from './platform/external/external-result.js';
import { AccessTokenVault } from './platform/whatsapp/access-token-vault.js';
import { MetaAccountClient } from './platform/whatsapp/meta-account-client.js';

const USAGE = [
  'Uso: pnpm restaurant:onboard <acción> <archivo.json>',
  '  save …     revisa la cuenta de Meta y guarda el restaurante. Se puede repetir',
  '  connect …  conecta el número: desde ahí, el bot contesta',
  'docs/alta-en-meta.md explica el archivo y los pasos.',
];

const REFERENCE =
  'https://developers.facebook.com/documentation/business-messaging/whatsapp/overview';
const ERROR_CODES =
  'https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes';

/** The settings of the processes that this command also needs, and the ones of its own. */
const SETTINGS = [
  'DATABASE_MIGRATION_URL',
  'CREDENTIALS_ENCRYPTION_KEY',
  'WHATSAPP_API_URL',
  'WHATSAPP_API_VERSION',
  'WHATSAPP_APP_SECRET',
] as const;

interface Outcome {
  ok: boolean;
  lines: string[];
}

const failure = (...lines: string[]): Outcome => ({ ok: false, lines });

async function run([action, path, ...rest]: string[]): Promise<Outcome> {
  if ((action !== 'save' && action !== 'connect') || !path || rest.length > 0) {
    return failure(...USAGE);
  }
  const content = await readFile(path).catch(() => undefined);
  if (content === undefined) {
    return failure(`No se pudo leer ${path}`);
  }
  const parsed = parseRestaurantFile(content);
  if (!parsed.ok) {
    return failure(
      `No se hizo nada. Corrige ${path}:`,
      ...parsed.problems.map((problem) => `  - ${problem}`),
    );
  }
  const { env } = process;
  const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim() ?? '';
  const missing: string[] = SETTINGS.filter((name) => !env[name]);
  if (action === 'save' && accessToken === '') {
    missing.push('WHATSAPP_ACCESS_TOKEN');
  }
  if (missing.length > 0) {
    return failure(`Falta ${missing.join(', ')}`);
  }

  const setting = (name: (typeof SETTINGS)[number]) => env[name] ?? '';
  const onboarding = new RestaurantOnboarding(
    setting('DATABASE_MIGRATION_URL'),
    new MetaAccountClient({
      apiUrl: setting('WHATSAPP_API_URL'),
      apiVersion: setting('WHATSAPP_API_VERSION'),
    }),
    new AccessTokenVault(setting('CREDENTIALS_ENCRYPTION_KEY')),
    new PostgresCatalog(new SystemClock()),
    setting('WHATSAPP_APP_SECRET'),
  );
  try {
    return action === 'save'
      ? await save(onboarding, parsed.file, accessToken)
      : await connect(onboarding, parsed.file, env.WHATSAPP_PIN?.trim());
  } catch (error) {
    // The last line says what happened; the ones before it, where Prisma was in our code.
    const reason = error instanceof Error ? error.message.trim().split('\n').at(-1) : undefined;
    return failure(
      `No se ${action === 'save' ? 'guardó' : 'conectó'} nada: falló la base de datos (${reason?.trim() ?? 'sin detalle'})`,
    );
  } finally {
    await onboarding.close();
  }
}

async function save(
  onboarding: RestaurantOnboarding,
  file: RestaurantFile,
  accessToken: string,
): Promise<Outcome> {
  const result = await onboarding.save(file, accessToken);
  if (!result.ok) {
    return failure('No se guardó nada.', ...describeProblem(result, file));
  }
  const { number, tokenExpiresAt, answers, missing } = result;
  const state = answers
    ? 'El bot ya contesta: Meta ya manda aquí los mensajes de este número'
    : 'El bot todavía no contesta';
  return {
    ok: true,
    lines: [
      `${file.name}: guardado. ${state}`,
      ...(answers ? missing.map((one) => `  Urgente. ${WHAT_IS_MISSING[one]}`) : []),
      `  Número: ${file.whatsappNumber}${number.name && `. El cliente lo ve como «${number.name}»`}`,
      `  Identificador en Meta: ${number.id}. Es el que piden catalog:load y staff:access`,
      ...describeExpiry(tokenExpiresAt),
    ],
  };
}

async function connect(
  onboarding: RestaurantOnboarding,
  file: RestaurantFile,
  pin: string | undefined,
): Promise<Outcome> {
  const result = await onboarding.connect(file, pin);
  if (!result.ok) {
    return failure('No quedó conectado.', ...describeProblem(result, file));
  }
  const { number, registered, webhookUrl, tokenExpiresAt } = result;
  return {
    ok: true,
    lines: [
      `${file.name}: conectado. Escribe al ${file.whatsappNumber} para probarlo`,
      registered
        ? '  Número: registrado. Guarda el PIN: Meta lo pide para moverlo o borrarlo'
        : '  Número: ya estaba registrado',
      `  Los mensajes llegan a ${webhookUrl}. Revisa que sea la dirección de este entorno`,
      ...(number.isOnBusinessApp
        ? [
            '  También está en la app WhatsApp Business. Contesta solo desde el panel: el bot no se entera de lo que se escribe en la app',
          ]
        : []),
      ...describeExpiry(tokenExpiresAt),
    ],
  };
}

function describeExpiry(expiresAt: Date | null): string[] {
  if (!expiresAt) {
    return [];
  }
  const day = expiresAt.toLocaleDateString('es-CO', {
    dateStyle: 'long',
    timeZone: 'America/Bogota',
  });
  return [`  Atención: el token vence el ${day}. Antes de ese día, guarda otro con «save»`];
}

const WHAT_IS_MISSING: Record<Missing, string> = {
  menu: 'Ningún plato a la venta: carga el menú con catalog:load',
  zones: 'Ninguna zona activa: carga las zonas con catalog:load',
  staff: 'Nadie puede entrar al panel: crea un acceso con staff:access',
};

function describeProblem(problem: OnboardingProblem, file: RestaurantFile): string[] {
  switch (problem.problem) {
    case 'meta_failed':
      return describeFailure(problem.step, problem.failure);
    case 'invalid_token':
      return ['El token ya no sirve o no está completo: genera otro y guárdalo con «save»'];
    case 'missing_permissions':
      return [`Al token le falta permiso: ${problem.permissions.join(', ')}`];
    case 'unknown_number':
      return [
        `La cuenta ${file.messagingAccountId} no tiene el número ${file.whatsappNumber}. Revisa los dos en el archivo`,
      ];
    case 'only_on_app':
      return [
        'El número está en uso en la app WhatsApp Business. Registrarlo aquí podría sacarlo de ella:',
        'conéctalo por coexistencia o usa otro número, como dice docs/alta-en-meta.md',
      ];
    case 'other_restaurant':
      return [`Ese número es de «${problem.name}», y el archivo es de «${file.name}»`];
    case 'other_number':
      return [
        `«${file.name}» ya está guardado con el número ${problem.whatsappNumber}. Si cambió de número, docs/alta-en-meta.md dice qué hacer`,
      ];
    case 'not_saved':
      return ['Lo que dice el archivo no está guardado, o el número cambió: corre antes «save»'];
    case 'sealed_token':
      return [
        'El token guardado no se puede abrir con esta CREDENTIALS_ENCRYPTION_KEY: guárdalo otra vez con «save»',
      ];
    case 'not_ready':
      return problem.missing.map((missing) => WHAT_IS_MISSING[missing]);
    case 'no_webhook':
      return [
        'La app no tiene un webhook activo que reciba el campo «messages». Configúralo en Meta',
        'con la dirección https://<dominio de la api>/webhooks/whatsapp',
      ];
    case 'pin_needed':
      return ['Para registrar el número falta WHATSAPP_PIN, de seis cifras'];
  }
}

const STEPS: Record<MetaStep, string> = {
  token: 'revisar el token',
  number: 'buscar el número',
  subscribed: 'mirar si la app ya recibe los mensajes',
  webhook: 'mirar el webhook de la app',
  register: 'registrar el número',
  subscribe: 'suscribir la app a los mensajes',
};

const ADVICE: Partial<Record<MetaStep, string>> = {
  token: 'Revisa que appId, WHATSAPP_APP_SECRET y el token sean de la misma app',
  number: 'Revisa messagingAccountId, y que el usuario del sistema tenga acceso a esa cuenta',
};

/** By code, when Meta says something that has another solution. */
const ADVICE_BY_CODE: Record<string, string> = {
  133005: 'El PIN no es el que ya tenía el número. Si nadie lo sabe, cámbialo en WhatsApp Manager',
  133016: 'Ya se intentó registrar demasiadas veces: espera 72 horas',
};

function describeFailure(step: MetaStep, result: ExternalFailure): string[] {
  if (result.reason === 'invalid_response') {
    return [`Meta contestó algo que no se esperaba al ${STEPS[step]}. Compara con ${REFERENCE}`];
  }
  if (result.reason !== 'rejected') {
    return [
      `Meta no respondió bien al ${STEPS[step]} (${result.reason}). Corre el comando otra vez: lo que ya quedó hecho no se repite`,
    ];
  }
  const advice = ADVICE_BY_CODE[result.code] ?? ADVICE[step];
  return [
    `Meta no aceptó ${STEPS[step]}: código ${result.code}`,
    ...(advice ? [advice] : []),
    `Los códigos están en ${ERROR_CODES}`,
  ];
}

const { ok, lines } = await run(process.argv.slice(2));
(ok ? process.stdout : process.stderr).write(`${lines.join('\n')}\n`);
process.exitCode = ok ? 0 : 1;
