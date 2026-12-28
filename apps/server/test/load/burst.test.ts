import { expect, it } from '@jest/globals';
import { z } from 'zod';

import { type BurstReport, runBurst } from './burst.js';

const { LOAD_TURNS_PER_MINUTE: turnsPerMinute, LOAD_MINUTES: minutes } = z
  .object({
    LOAD_TURNS_PER_MINUTE: z.coerce.number().int().positive().default(29),
    LOAD_MINUTES: z.coerce.number().int().positive().default(5),
  })
  .parse(process.env);

/** Of docs/producto.md: 95 of every 100 answers. */
const ANSWER_LIMIT_MS = 15_000;
/** Of «Qué se vigila», in docs/arquitectura.md. There it has to last 2 minutes; here, once fails. */
const PENDING_LIMIT_MS = 30_000;
/** Of the same table. */
const CONNECTIONS_SHARE = 0.8;

it(
  `answers ${turnsPerMinute.toString()} turns a minute, once each and on time`,
  async () => {
    const report = await runBurst({ turnsPerMinute, minutes });
    process.stdout.write(`\n${describeBurst(report)}\n\n`);

    expect(report).toMatchObject({
      unanswered: 0,
      unexpected: 0,
      failedMessages: 0,
      webhooksRepeated: 0,
      complaints: [],
    });
    expect(report.confirmations).toBeGreaterThan(0);
    expect(report.orders).toBe(report.confirmations);
    expect(percentile(report.waitsMs, 95)).toBeLessThan(ANSWER_LIMIT_MS);
    expect(report.oldestPendingMs).toBeLessThan(PENDING_LIMIT_MS);
    expect(report.connections).toBeLessThanOrEqual(report.connectionsLimit * CONNECTIONS_SHARE);
  },
  (minutes + 3) * 60_000,
);

function percentile(values: number[], percent: number): number {
  const sorted = values.toSorted((one, other) => one - other);
  return sorted[Math.ceil((sorted.length * percent) / 100) - 1] ?? NaN;
}

/** For a person, and to paste in the pull request. */
function describeBurst(report: BurstReport): string {
  const seconds = (milliseconds: number) =>
    `${(milliseconds / 1_000).toFixed(1).replace('.', ',')} s`;
  const spread = (values: number[], show: (value: number) => string) =>
    [50, 95, 100].map((percent) => show(percentile(values, percent))).join(' · ');
  const rows: [string, string][] = [
    ['Turnos', `${report.turns.toString()} en ${report.minutes.toString()} min`],
    ['Llamadas al modelo por minuto', report.modelCallsPerMinute.toFixed(0)],
    [
      'Sin respuesta · respuestas de más',
      `${report.unanswered.toString()} · ${report.unexpected.toString()}`,
    ],
    ['Espera del cliente: mitad · 95 % · máximo', spread(report.waitsMs, seconds)],
    [
      'Webhook: mitad · 95 % · máximo',
      spread(report.webhookMs, (value) => `${value.toFixed(0)} ms`),
    ],
    [
      'Webhooks recibidos · repetidos',
      `${report.webhookMs.length.toString()} · ${report.webhooksRepeated.toString()}`,
    ],
    ['Turno pendiente más antiguo', seconds(report.oldestPendingMs)],
    ['Turnos a la vez, máximo', report.turnsAtOnce.toString()],
    [
      'Conexiones a Postgres, máximo',
      `${report.connections.toString()} de ${report.connectionsLimit.toString()}`,
    ],
    [
      'Pedidos confirmados, con una comanda',
      `${report.orders.toString()} de ${report.confirmations.toString()}`,
    ],
    [
      'Mensajes fallidos · advertencias',
      `${report.failedMessages.toString()} · ${report.complaints.length.toString()}`,
    ],
  ];
  return [
    '| Medida | Resultado |',
    '| --- | --- |',
    ...rows.map(([name, value]) => `| ${name} | ${value} |`),
  ].join('\n');
}
