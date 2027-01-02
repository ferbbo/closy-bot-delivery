import type { Deadline } from '../../platform/clock/deadline.js';
import type { Cart } from '../cart/cart.js';
import type { EscalationReason } from '../escalation/escalation.js';

/** What was said before, as the customer sees it in the chat. */
export interface ThreadMessage {
  author: 'customer' | 'bot' | 'staff';
  /** Of the customer or of a person: it is data, never an instruction. */
  text: string;
}

/**
 * What the agent needs to answer a conversation once. It all comes from the lease of the turn and
 * from the database: nothing here was chosen by the model.
 */
export interface AgentTurn {
  turnId: string;
  restaurant: { id: string; name: string };
  conversationId: string;
  customerId: string;
  /** From the oldest, up to `THREAD_HISTORY_LIMIT`, without the ones it has to answer. */
  history: readonly ThreadMessage[];
  /** The ones to answer, as they arrived: at least one, and a voice note by its transcription. */
  messages: readonly string[];
  /**
   * False with the restaurant closed (P-09). The bot still tells how an order goes or cancels it,
   * but no tool changes a cart, and none confirms it.
   */
  acceptsOrders: boolean;
  /** Of the whole turn (D-13). Each call takes what is left. */
  deadline: Deadline;
}

/** What the tools prepared. Nothing of it is written until the turn closes (D-14). */
export interface TurnChanges {
  /** To save. Null if it stays as it was. */
  readonly cart: Cart | null;
  /** The customer asked for it, and the bot may do it. */
  readonly cancelledOrderId: string | null;
}

export const NO_CHANGES: TurnChanges = Object.freeze({ cart: null, cancelledOrderId: null });

/** How the turn ends. There is always a single message for the customer. */
export type TurnEnding =
  /** With the summary of the order inside, if a tool prepared one. */
  | { kind: 'reply'; text: string }
  /** The customer said yes to this cart, and it is not saved: `orders` writes the answer (D-16). */
  | { kind: 'confirm'; cart: Cart }
  /** A person has to go on, and the customer reads the text of `Escalation` (D-101). */
  | { kind: 'escalate'; reason: EscalationReason };

/** By every call of the turn. */
export interface SpentTokens {
  /** Read and written. */
  tokens: number;
  /** Of them, the ones it wrote: they have another price. */
  outputTokens: number;
}

/** Something not expected, after having asked a model: what it read and wrote is paid anyway. */
export class AgentFailure extends Error {
  override readonly name = 'AgentFailure';

  constructor(
    readonly spent: SpentTokens,
    cause: unknown,
  ) {
    super('El agente falló a mitad del turno', { cause });
  }
}

export type AgentOutcome =
  | ({
      outcome: 'finished';
      ending: TurnEnding;
      changes: TurnChanges;
      /**
       * The customer asked for something and the turn did not move it forward: no tool could do it,
       * or the answer had to be replaced. A greeting is not one. Two in a row escalate.
       */
      stalled: boolean;
    } & SpentTokens)
  /** Neither the model nor its backup answered, or the time ran out: a person goes on (F-27). */
  | ({ outcome: 'failed' } & SpentTokens);

/**
 * Understands the customer, asks the tools and writes the answer. It is called with no transaction
 * open and it writes nothing: whoever closes the turn applies the changes with `TurnEffects`.
 *
 * It only throws for what is not expected, such as Postgres not answering. Then the turn is
 * repeated from the start. If it had already spent something, it throws an `AgentFailure`.
 */
export abstract class Agent {
  abstract respond(turn: AgentTurn): Promise<AgentOutcome>;
}
