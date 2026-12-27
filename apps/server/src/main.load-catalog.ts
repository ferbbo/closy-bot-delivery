import { readFile } from 'node:fs/promises';

import { parseCatalogFile } from './modules/catalog/catalog-file.js';
import { CatalogLoader, type LoadResult } from './modules/catalog/catalog-loader.js';
import { PostgresCatalog } from './modules/catalog/postgres-catalog.js';
import { SystemClock } from './platform/clock/clock.js';
import { Database } from './platform/database/database.js';
import { SafeError } from './platform/logging/safe-error.js';

const USAGE = [
  'Uso: pnpm catalog:load <identificador del número en Meta> <archivo.json>',
  'El README explica el formato del archivo.',
];

interface Outcome {
  ok: boolean;
  lines: string[];
}

const failure = (...lines: string[]): Outcome => ({ ok: false, lines });

async function run([phoneNumberId, path, ...rest]: string[]): Promise<Outcome> {
  if (!phoneNumberId || !path || rest.length > 0) {
    return failure(...USAGE);
  }
  // Not the owner of the tables: with this role the load can only touch its own restaurant.
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    return failure('Falta DATABASE_URL');
  }
  const content = await readFile(path).catch(() => undefined);
  if (content === undefined) {
    return failure(`No se pudo leer ${path}`);
  }
  const parsed = parseCatalogFile(content);
  if (!parsed.ok) {
    return failure(`No se cargó nada. Corrige ${path}:`, ...parsed.problems.map(asItem));
  }

  const database = new Database(databaseUrl);
  try {
    await database.onModuleInit();
    const restaurantId = await database.findRestaurantByPhoneNumberId(phoneNumberId);
    if (restaurantId === undefined) {
      return failure(`Ningún restaurante tiene el número ${phoneNumberId}`);
    }
    const loader = new CatalogLoader(new PostgresCatalog(new SystemClock()));
    const result = await database.withRestaurant(restaurantId, (context) =>
      loader.load(context, parsed.file),
    );
    return describeResult(parsed.file.restaurant, result);
  } catch (error) {
    if (error instanceof SafeError) {
      return failure(error.message);
    }
    // The last line says what happened; the ones before it, where Prisma was in our code.
    const reason = error instanceof Error ? error.message.trim().split('\n').at(-1) : undefined;
    return failure(`No se cargó nada: falló la base de datos (${reason?.trim() ?? 'sin detalle'})`);
  } finally {
    await database.onApplicationShutdown();
  }
}

function describeResult(restaurant: string, result: LoadResult): Outcome {
  if (result.outcome === 'other_restaurant') {
    return failure(
      `No se cargó nada: el archivo es de «${restaurant}» y ese número es de «${result.name}»`,
    );
  }
  const products = `${result.products.toString()} ${result.products === 1 ? 'plato' : 'platos'}`;
  const zones = `${result.zones.toString()} ${result.zones === 1 ? 'zona' : 'zonas'}`;
  return {
    ok: true,
    lines: [
      `${restaurant}: ${products} y ${zones}`,
      ...section('Ya no están en el archivo y quedaron como agotados', result.retiredProducts),
      ...section('Zonas que ya no están en el archivo y se desactivaron', result.retiredZones),
      ...section('Siguen agotados: reactívalos en el panel si ya hay', result.soldOut),
      ...section(
        'Quedaron a la venta, pero había algo agotado con ese nombre. Revísalos',
        result.possiblySoldOut,
      ),
    ],
  };
}

function section(title: string, names: string[]): string[] {
  return names.length === 0 ? [] : [`${title}:`, ...names.map(asItem)];
}

function asItem(line: string): string {
  return `  - ${line}`;
}

const { ok, lines } = await run(process.argv.slice(2));
(ok ? process.stdout : process.stderr).write(`${lines.join('\n')}\n`);
process.exitCode = ok ? 0 : 1;
