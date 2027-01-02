import { type AdminAccountOutcome, AdminAccounts } from './admin/access/admin-accounts.js';

const USAGE = [
  'Uso: pnpm admin:access <acción> <usuario>',
  '  create … "<nombre>"  crea el acceso a la administración y muestra su clave',
  '  password …           da otra clave, y vuelve a dejar entrar a quien estaba desactivado',
  '  deactivate …         deja de entrar enseguida',
];

interface Outcome {
  ok: boolean;
  lines: string[];
}

type Action = (accounts: AdminAccounts) => Promise<AdminAccountOutcome>;

const failure = (...lines: string[]): Outcome => ({ ok: false, lines });

function readAction([action, username, name, ...rest]: string[]): Action | null {
  if (!username || rest.length > 0) {
    return null;
  }
  const fullName = name?.trim();
  if (action === 'create') {
    return fullName ? (accounts) => accounts.create(username, fullName) : null;
  }
  if (name !== undefined) {
    return null;
  }
  switch (action) {
    case 'password':
      return (accounts) => accounts.changePassword(username);
    case 'deactivate':
      return (accounts) => accounts.deactivate(username);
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
  const accounts = new AdminAccounts(ownerUrl);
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

function describeOutcome(result: AdminAccountOutcome): Outcome {
  switch (result.outcome) {
    case 'done':
      return {
        ok: true,
        lines: [
          `Administración: ${result.password ? 'acceso listo' : 'acceso desactivado'}`,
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
    case 'taken':
      return failure('Ya hay un acceso con ese usuario. Elige otro, o usa «password» si es tuyo');
    case 'unknown_username':
      return failure('No hay un acceso a la administración con ese usuario');
  }
}

const { ok, lines } = await run(process.argv.slice(2));
(ok ? process.stdout : process.stderr).write(`${lines.join('\n')}\n`);
process.exitCode = ok ? 0 : 1;
