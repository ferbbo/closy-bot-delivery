import { formatPesos } from '../../src/platform/text/pesos.js';
import type { AgentResult, ConversationResult, PlacedOrder, Verdict } from './compare-agents.js';
import type { TranscriberResult } from './compare-transcribers.js';
import type { ExpectedOrder } from './comparison-folder.js';

export interface ComparisonResults {
  agents: AgentResult[];
  transcribers: TranscriberResult[];
}

const VERDICTS: Record<Verdict, string> = {
  right: 'bien',
  wrong: 'mal',
  unfinished: 'sin terminar',
};

/** Only figures and names of candidates: it can be printed and pasted in a pull request. */
export function describeSummary({ agents, transcribers }: ComparisonResults): string {
  const tables: string[] = [];
  if (agents.length > 0) {
    tables.push(
      table(
        [
          'Modelo',
          'Acertadas',
          'Sin terminar',
          'Espera: mitad · 95 %',
          'Llamadas por conversación',
          'Tokens por conversación',
          'Costo por conversación',
          'Fallos',
        ],
        agents.map(agentRow),
      ),
    );
  }
  if (transcribers.length > 0) {
    tables.push(
      table(
        [
          'Transcriptor',
          'Palabras equivocadas',
          'Notas transcritas',
          'Espera: mitad · 95 %',
          'Costo por minuto',
          'Fallos',
        ],
        transcribers.map(transcriberRow),
      ),
    );
  }
  return tables.join('\n\n');
}

/** With everything that was said: it never leaves the private folder. */
export function describeDetails({ agents, transcribers }: ComparisonResults): string {
  return [
    ...agents.flatMap(({ candidate, conversations }) => [
      `## ${candidate.name}`,
      table(
        ['Conversación', 'Resultado'],
        conversations.map(({ name, verdict }) => [name, VERDICTS[verdict]]),
      ),
      ...conversations.map(describeConversation),
    ]),
    ...transcribers.flatMap(({ candidate, notes }) => [
      `## ${candidate.name}`,
      ...notes.map(({ name, said, heard, errors, words }) =>
        [
          `### ${name}: ${heard === null ? 'sin transcribir' : `${errors.toString()} de ${words.toString()} palabras`}`,
          `- Se dijo: ${said}`,
          `- Se oyó: ${orNothing(heard)}`,
        ].join('\n'),
      ),
    ]),
  ].join('\n\n');
}

function agentRow({
  candidate: { name, price },
  conversations,
  waitsMs,
  calls,
  inputTokens,
  outputTokens,
  failures,
}: AgentResult): string[] {
  const total = conversations.length;
  const count = (wanted: Verdict) =>
    conversations.filter(({ verdict }) => verdict === wanted).length;
  const cost = price
    ? (inputTokens * price.input + outputTokens * price.output) / 1_000_000 / total
    : null;
  return [
    name,
    `${count('right').toString()} de ${total.toString()}`,
    count('unfinished').toString(),
    spread(waitsMs),
    decimal(calls / total, 1),
    formatPesos((inputTokens + outputTokens) / total).slice(1),
    dollars(cost),
    describeFailures(failures),
  ];
}

function transcriberRow({
  candidate: { name, pricePerMinute },
  notes,
  failures,
}: TranscriberResult): string[] {
  const heard = notes.filter((note) => note.heard !== null);
  const sum = (of: (note: (typeof notes)[number]) => number) =>
    heard.reduce((total, note) => total + of(note), 0);
  const words = sum((note) => note.words);
  return [
    name,
    words === 0 ? '—' : `${decimal((sum((note) => note.errors) * 100) / words, 1)} %`,
    `${heard.length.toString()} de ${notes.length.toString()}`,
    spread(heard.map(({ waitMs }) => waitMs)),
    dollars(pricePerMinute),
    describeFailures(failures),
  ];
}

function describeConversation({
  name,
  verdict,
  expected,
  orders,
  escalatedFor,
  chat,
}: ConversationResult): string {
  const inCharge = (isPerson: boolean) =>
    isPerson ? 'la atiende una persona' : 'la atiende el bot';
  const placed = orders.length === 0 ? 'ningún pedido' : orders.map(describeOrder).join('; y ');
  return [
    `### ${name}: ${VERDICTS[verdict]}`,
    [
      `- Se esperaba: ${expected.order ? describeOrder(expected.order) : 'ningún pedido'}; ${inCharge(expected.escalated)}`,
      `- Quedó: ${placed}; ${inCharge(escalatedFor !== null)}${escalatedFor === null ? '' : ` (${escalatedFor})`}`,
    ].join('\n'),
    ...chat.flatMap(({ customer, bot }) => [
      ...customer.map((text) => quote('Cliente', text)),
      quote('Bot', orNothing(bot)),
    ]),
  ].join('\n\n');
}

function describeOrder({ items, total }: ExpectedOrder | PlacedOrder): string {
  const lines = items.map(({ name, quantity, modifiers }) => {
    const options = modifiers.length > 0 ? ` (${modifiers.join(', ')})` : '';
    return `${quantity.toString()} × ${name}${options}`;
  });
  return [...lines, ...(total === null ? [] : [`total ${formatPesos(total)}`])].join(', ');
}

function quote(author: string, text: string): string {
  return `> **${author}:** ${text.replaceAll('\n', '\n> ')}`;
}

function orNothing(text: string | null): string {
  return text === null || text === '' ? '(nada)' : text;
}

function describeFailures(failures: Record<string, number>): string {
  const reasons = Object.entries(failures).map(
    ([reason, times]) => `${reason} × ${times.toString()}`,
  );
  return reasons.length === 0 ? 'ninguno' : reasons.join(', ');
}

function spread(values: number[]): string {
  const sorted = values.toSorted((one, other) => one - other);
  return [50, 95]
    .map((percent) => sorted[Math.ceil((sorted.length * percent) / 100) - 1])
    .map((value) => (value === undefined ? '—' : `${decimal(value / 1_000, 1)} s`))
    .join(' · ');
}

function dollars(value: number | null): string {
  return value === null ? 'sin precio' : `US$ ${decimal(value, 4)}`;
}

function decimal(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

function table(headings: string[], rows: string[][]): string {
  const line = (cells: string[]) =>
    `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`;
  return [line(headings), line(headings.map(() => '---')), ...rows.map(line)].join('\n');
}
