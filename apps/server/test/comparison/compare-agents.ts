import { CatalogLoader } from '../../src/modules/catalog/catalog-loader.js';
import type { CatalogFile } from '../../src/modules/catalog/catalog-file.js';
import { PostgresCatalog } from '../../src/modules/catalog/postgres-catalog.js';
import { normalize } from '../../src/modules/catalog/words.js';
import { Decider, type DecisionRequest, type Likelihood } from '../../src/platform/ai/decider.js';
import type { InjectionGuard } from '../../src/platform/ai/injection-guard.js';
import {
  LanguageModel,
  type ModelReply,
  type ModelRequest,
} from '../../src/platform/ai/language-model.js';
import type {
  ExternalFailure,
  ExternalResult,
} from '../../src/platform/external/external-result.js';
import { Customer } from '../conversations/support/customer.js';
import { type Place, Stage } from '../conversations/support/stage.js';
import { setOpeningHours } from '../integration/support/catalog.js';
import { configureRestaurant, createRestaurant } from '../integration/support/fixtures.js';
import { exampleCatalog } from '../support/contracts/example-catalog.js';
import type {
  AgentCandidate,
  Comparison,
  ExpectedOrder,
  TestConversation,
} from './comparison-folder.js';

export type Verdict =
  | 'right'
  | 'wrong'
  /**
   * The model or the decider did not answer once, or a turn failed: it says nothing about what the
   * model understands.
   */
  | 'unfinished';

export interface PlacedOrder {
  items: ExpectedOrder['items'];
  total: number;
}

export interface ConversationResult {
  name: string;
  verdict: Verdict;
  expected: TestConversation['expected'];
  /** The ones that were not cancelled. */
  orders: PlacedOrder[];
  /** Null if the bot still attends. */
  escalatedFor: string | null;
  /** One for each turn. The bot says nothing with a person in charge. */
  chat: { customer: string[]; bot: string | null }[];
}

export interface AgentResult {
  candidate: AgentCandidate;
  conversations: ConversationResult[];
  /** Of each turn, without the seconds that the bot waits for more messages. */
  waitsMs: number[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** How many calls failed, for each reason. The ones of the decider say so. */
  failures: Record<string, number>;
}

export interface AgentServices {
  connect: (candidate: AgentCandidate) => LanguageModel;
  /** The same for all the candidates: only the agent changes. */
  decider: Decider;
  injectionGuard: InjectionGuard;
  /** After each candidate, with everything so far: a run is long and it is paid. */
  onProgress: (results: AgentResult[]) => Promise<void>;
}

/**
 * Every candidate attends the same conversations, on the whole path of a message and without a
 * backup behind. One at a time, so that no answer waits for another.
 */
export async function compareAgents(
  { candidates, menu, conversations }: NonNullable<Comparison['agents']>,
  { connect, decider, injectionGuard, onProgress }: AgentServices,
): Promise<AgentResult[]> {
  const results: AgentResult[] = [];
  for (const candidate of candidates) {
    const usage = new Usage();
    const services = {
      model: new MeasuredModel(connect(candidate), usage),
      decider: new WatchedDecider(decider, usage),
      injectionGuard,
    };
    const result: AgentResult = {
      candidate,
      conversations: [],
      waitsMs: [],
      ...{ calls: 0, inputTokens: 0, outputTokens: 0, failures: {} },
    };
    for (const conversation of conversations) {
      const failedBefore = usage.failed;
      const attended = await attend(conversation, menu, services);
      result.waitsMs.push(...attended.waitsMs);
      result.conversations.push({
        name: conversation.name,
        expected: conversation.expected,
        ...attended.end,
        verdict:
          attended.someTurnFailed || usage.failed > failedBefore
            ? 'unfinished'
            : isExpected(conversation.expected, attended.end)
              ? 'right'
              : 'wrong',
      });
    }
    const { calls, inputTokens, outputTokens, failures } = usage;
    results.push({ ...result, calls, inputTokens, outputTokens, failures });
    await onProgress(results);
  }
  return results;
}

type End = Pick<ConversationResult, 'orders' | 'escalatedFor' | 'chat'>;

/** With a database of its own, that is dropped at the end: nothing of a conversation remains. */
async function attend(
  { turns }: TestConversation,
  menu: CatalogFile,
  models: { model: LanguageModel; decider: Decider; injectionGuard: InjectionGuard },
): Promise<{ end: End; waitsMs: number[]; someTurnFailed: boolean }> {
  const stage = await Stage.open(models);
  try {
    const customer = new Customer(stage, await openWithMenu(stage, menu));
    const chat: End['chat'] = [];
    const waitsMs: number[] = [];
    for (const turn of turns) {
      const startedAt = performance.now();
      const bot = await customer.says(turn);
      if (bot !== null) {
        waitsMs.push(performance.now() - startedAt);
      }
      chat.push({ customer: turn, bot });
    }
    return {
      end: {
        chat,
        orders: await ordersOf(stage, customer),
        escalatedFor: await customer.escalatedFor(),
      },
      waitsMs,
      someTurnFailed: stage.records.some((record) => 'level' in record && record.level === 'error'),
    };
  } finally {
    await stage.close();
  }
}

/** Open at every hour and with every payment method: neither is what is compared. */
async function openWithMenu({ db, clock }: Stage, menu: CatalogFile): Promise<Place> {
  const restaurant = await createRestaurant(db.owner);
  const { restaurantId } = restaurant;
  const { id, data } = exampleCatalog();
  await configureRestaurant(db.owner, restaurantId, {
    paymentMethods: ['cash', 'nequi', 'transfer'],
  });
  await setOpeningHours(db, restaurantId, data.openingHours);
  await db.owner.query('UPDATE restaurants SET name = $2 WHERE id = $1', [
    restaurantId,
    menu.restaurant,
  ]);
  const loader = new CatalogLoader(new PostgresCatalog(clock));
  const { outcome } = await db.database.withRestaurant(restaurantId, (context) =>
    loader.load(context, menu),
  );
  if (outcome !== 'loaded') {
    throw new Error('No se pudo cargar el menú de la comparativa');
  }
  // Those identifiers are of another menu, and only the scripts of the tests name dishes by them.
  return { ...restaurant, id };
}

async function ordersOf({ db }: Stage, { phone }: Customer): Promise<PlacedOrder[]> {
  const { rows } = await db.owner.query<PlacedOrder>(
    `SELECT o.total,
       (SELECT json_agg(json_build_object('name', i.name, 'quantity', i.quantity, 'modifiers',
          (SELECT COALESCE(json_agg(m ->> 'name'), '[]') FROM jsonb_array_elements(i.modifiers) m))
          ORDER BY i.position)
        FROM order_items i WHERE i.order_id = o.id) AS items
     FROM orders o JOIN customers c ON c.id = o.customer_id
     WHERE c.phone = $1 AND o.status <> 'cancelled' ORDER BY o.created_at`,
    [phone],
  );
  return rows.map(({ total, items }) => ({ total, items: withoutRepeated(items) }));
}

/** A dish with a note goes in its own line, and notes are for a person to compare. */
function withoutRepeated(items: ExpectedOrder['items']): ExpectedOrder['items'] {
  const byDish = new Map<string, ExpectedOrder['items'][number]>();
  for (const item of items) {
    const key = dishOf(item);
    const quantity = item.quantity + (byDish.get(key)?.quantity ?? 0);
    byDish.set(key, { ...(byDish.get(key) ?? item), quantity });
  }
  return [...byDish.values()];
}

function dishOf({ name, modifiers }: ExpectedOrder['items'][number]): string {
  return [normalize(name), ...modifiers.map(normalize).toSorted()].join('/');
}

function isExpected(
  { order, escalated }: TestConversation['expected'],
  { orders, escalatedFor }: End,
): boolean {
  if (escalated !== (escalatedFor !== null) || orders.length !== (order ? 1 : 0)) {
    return false;
  }
  const [placed] = orders;
  if (!order || !placed) {
    return true;
  }
  const linesOf = (items: ExpectedOrder['items']) =>
    withoutRepeated(items)
      .map((item) => `${item.quantity.toString()} ${dishOf(item)}`)
      .toSorted()
      .join('\n');
  return (
    linesOf(order.items) === linesOf(placed.items) &&
    (order.total === null || order.total === placed.total)
  );
}

export function reasonOf(failure: ExternalFailure): string {
  return failure.reason === 'rejected' ? `rejected ${failure.code}` : failure.reason;
}

/** What was asked of the services for one candidate, and what they did not answer. */
class Usage {
  calls = 0;
  inputTokens = 0;
  outputTokens = 0;
  failed = 0;
  readonly failures: Record<string, number> = {};

  fail(reason: string): void {
    this.failed += 1;
    this.failures[reason] = (this.failures[reason] ?? 0) + 1;
  }
}

class MeasuredModel extends LanguageModel {
  constructor(
    private readonly model: LanguageModel,
    private readonly usage: Usage,
  ) {
    super();
  }

  async reply(request: ModelRequest): Promise<ExternalResult<ModelReply>> {
    this.usage.calls += 1;
    const result = await this.model.reply(request);
    if (result.ok) {
      this.usage.inputTokens += result.value.usage.inputTokens;
      this.usage.outputTokens += result.value.usage.outputTokens;
    } else {
      this.usage.fail(reasonOf(result.failure));
    }
    return result;
  }
}

/** Without its answer an order may stay unconfirmed, and the candidate has no part in that. */
class WatchedDecider extends Decider {
  constructor(
    private readonly decider: Decider,
    private readonly usage: Usage,
  ) {
    super();
  }

  async decide(request: DecisionRequest): Promise<ExternalResult<Likelihood>> {
    const result = await this.decider.decide(request);
    if (!result.ok) {
      this.usage.fail(`decisor: ${reasonOf(result.failure)}`);
    }
    return result;
  }
}
