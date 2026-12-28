import { type AccountOutcome, StaffAccounts } from './panel/access/staff-accounts.js';

const USAGE = [
  'Uso: pnpm staff:access <acción> <identificador del número en Meta> <usuario>',
  '  create … "<nombre>"  crea el acceso y muestra su clave',
  '  password …           da otra clave, y vuelve a dejar entrar a quien estaba desactivado',
  '  deactivate …         deja de entrar enseguida',
];

interface Outcome {
  ok: boolean;
  lines: string[];
}

type Action = (accounts: StaffAccounts) => Promise<AccountOutcome>;

const failure = (...lines: string[]): Outcome => ({ ok: false, lines });

function readAction([action, phoneNumberId, username, name, ...rest]: string[]): Action | null {
  if (!phoneNumberId || !username || rest.length > 0) {
    return null;
  }
  const who = { phoneNumberId, username };
  const fullName = name?.trim();
  if (action === 'create') {
    return fullName ? (accounts) => accounts.create({ ...who, name: fullName }) : null;
  }
  if (name !== undefined) {
    return null;
  }
  switch (action) {
    case 'password':
      return (accounts) => accounts.changePassword(who);
    case 'deactivate':
      return (accounts) => accounts.deactivate(who);
    default:
      return null;
  }
}

async function run(args: string[]): Promise<Outcome> {
  const action = readAction(args);
  if (!action) {
    return failure(...USAGE);
  }
  // The owner of the tables: the application cannot write the accesses.
  const ownerUrl = process.env.DATABASE_MIGRATION_URL;
  if (!ownerUrl) {
    return failure('Falta DATABASE_MIGRATION_URL');
  }
  const accounts = new StaffAccounts(ownerUrl);
  try {
    return describeOutcome(await action(accounts));
  } catch (error) {
    // The last line says what happened; the ones before it, where Prisma was in our code.
    const reason = error instanceof Error ? error.message.trim().split('\n').at(-1) : undefined;
    return failure(
      `No se cambió nada: falló la base de datos (${reason?.trim() ?? 'sin detalle'})`,
    );
  } finally {
    await accounts.close();
  }
}

function describeOutcome(result: AccountOutcome): Outcome {
  const [, phoneNumberId = '', username = ''] = process.argv.slice(2);
  switch (result.outcome) {
    case 'done':
      return {
        ok: true,
        lines: [
          `${result.restaurant}: ${result.password ? 'acceso listo' : 'acceso desactivado'}`,
          `  Usuario: ${result.username}`,
          ...(result.password
            ? [
                `  Clave: ${result.password}`,
                'Anótala ahora: no se puede volver a ver. Si se pierde, da otra con «password».',
              ]
            : []),
        ],
      };
    case 'invalid_username':
      return failure(
        'El usuario lleva de 3 a 60 letras sin tilde, números, puntos o guiones, y empieza por letra o número',
      );
    case 'unknown_restaurant':
      return failure(`Ningún restaurante tiene el número ${phoneNumberId}`);
    case 'taken':
      return failure(
        `Ya hay un acceso con el usuario ${username.trim().toLowerCase()}. Elige otro, o usa «password» si es la misma persona`,
      );
    case 'unknown_username':
      return failure(`Ese restaurante no tiene un acceso con el usuario ${username}`);
  }
}

const { ok, lines } = await run(process.argv.slice(2));
(ok ? process.stdout : process.stderr).write(`${lines.join('\n')}\n`);
process.exitCode = ok ? 0 : 1;
