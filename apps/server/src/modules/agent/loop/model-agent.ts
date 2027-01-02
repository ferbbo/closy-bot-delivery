import { Injectable } from '@nestjs/common';

import {
  LanguageModel,
  type ModelMessage,
  type ToolCall,
} from '../../../platform/ai/language-model.js';
import {
  MESSAGE_TEXT_LIMIT,
  MODEL_LIMIT_MS,
  MODEL_OUTPUT_TOKENS,
  TOOL_ROUNDS_LIMIT,
} from '../../../platform/config/limits.js';
import { AppLogger, type LogFields } from '../../../platform/logging/app-logger.js';
import {
  Agent,
  AgentFailure,
  type AgentOutcome,
  type AgentTurn,
  type SpentTokens,
  type TurnEnding,
} from '../agent.js';
import { AgentTools, type ToolOutcome, type ToolSession } from '../agent-tools.js';
import { fromCustomer, withoutMarks } from '../customer-marks.js';
import { isToolName } from '../tool-arguments.js';
import { NOT_SURE, SUMMARY_ALONE } from './agent-texts.js';
import { ungroundedIn } from './grounding.js';
import { instructionsFor } from './instructions.js';

/** Why an answer is not sent, and what the model reads about it. */
interface Problem {
  reason: 'empty' | 'too_long' | 'ungrounded';
  correction: string;
}

/**
 * Asks the model, runs the tools that it asks for and reviews what it answers. It keeps nothing
 * between two turns.
 */
@Injectable()
export class ModelAgent extends Agent {
  private readonly logger: AppLogger;

  constructor(
    private readonly model: LanguageModel,
    private readonly tools: AgentTools,
    logger: AppLogger,
  ) {
    super();
    this.logger = logger.for(ModelAgent.name);
  }

  async respond(turn: AgentTurn): Promise<AgentOutcome> {
    if (isLate(turn)) {
      return { outcome: 'failed', tokens: 0, outputTokens: 0 };
    }
    const session = await this.tools.open(turn);
    const conversation = new Conversation(turn, session, this.model, this.tools, this.logger);
    try {
      return await conversation.respond();
    } catch (error) {
      throw new AgentFailure(conversation.spent(), error);
    }
  }
}

/** What is known of one turn while it runs. */
class Conversation {
  private readonly messages: ModelMessage[];
  /** What an answer may take its figures and links from. */
  private readonly sources: string[];
  private readonly usage = { inputTokens: 0, outputTokens: 0 };
  private rounds = 0;
  /** Null until a tool is used. */
  private someToolWorked: boolean | null = null;

  constructor(
    private readonly turn: AgentTurn,
    private readonly session: ToolSession,
    private readonly model: LanguageModel,
    private readonly tools: AgentTools,
    private readonly logger: AppLogger,
  ) {
    this.messages = messagesOf(turn, session.cart);
    this.sources = [session.cart];
  }

  async respond(): Promise<AgentOutcome> {
    let wasCorrected = false;
    // It ends: each lap spends one of the rounds, or the only correction.
    for (;;) {
      const result = await this.model.reply({
        instructions: instructionsFor(this.turn.restaurant.name),
        messages: this.messages,
        tools: [...this.tools.definitions],
        maxOutputTokens: MODEL_OUTPUT_TOKENS,
        timeoutMs: this.turn.deadline.remainingMs(MODEL_LIMIT_MS),
      });
      if (!result.ok) {
        return this.fail();
      }
      const { text, toolCalls, usage } = result.value;
      this.usage.inputTokens += usage.inputTokens;
      this.usage.outputTokens += usage.outputTokens;
      if (toolCalls.length > 0) {
        if (this.rounds === TOOL_ROUNDS_LIMIT) {
          return this.replace('rounds_limit');
        }
        this.messages.push({ role: 'assistant', text, toolCalls });
        const outcome = await this.runRound(toolCalls);
        if (outcome) {
          return outcome;
        }
        continue;
      }
      const answer = withoutMarks(text ?? '');
      const problem = this.review(answer);
      if (!problem) {
        const isStalled = this.someToolWorked === false;
        return this.finish({ kind: 'reply', text: this.withSummary(answer) }, isStalled);
      }
      if (wasCorrected) {
        return this.replace(problem.reason);
      }
      wasCorrected = true;
      this.messages.push(
        { role: 'assistant', text: answer, toolCalls: [] },
        { role: 'user', text: problem.correction },
      );
    }
  }

  /** How the turn ends, if one of the calls ends it. */
  private async runRound(calls: ToolCall[]): Promise<AgentOutcome | null> {
    this.rounds += 1;
    for (const call of calls) {
      if (isLate(this.turn)) {
        return this.fail();
      }
      const outcome = await this.session.run(call);
      this.reportTool(call, outcome);
      if (outcome.ending) {
        return this.finish(outcome.ending, false);
      }
      this.someToolWorked = this.someToolWorked === true || outcome.ok;
      this.sources.push(outcome.content);
      this.messages.push({ role: 'tool', toolCallId: call.id, result: outcome.content });
    }
    return null;
  }

  private review(text: string): Problem | null {
    if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(text)) {
      return {
        reason: 'empty',
        correction: 'Tu respuesta llegó vacía. Escríbele al cliente de una a tres frases.',
      };
    }
    if (text.length > MESSAGE_TEXT_LIMIT) {
      return {
        reason: 'too_long',
        correction: 'Tu respuesta no se envió: es muy larga. Escríbela de nuevo en tres frases.',
      };
    }
    // The name comes from the database, and it may carry a number.
    const { name } = this.turn.restaurant;
    const invented = ungroundedIn(name === '' ? text : text.replaceAll(name, ' '), [
      ...this.sources,
      this.session.summary ?? '',
    ]);
    return invented.length === 0
      ? null
      : {
          reason: 'ungrounded',
          correction: `Tu respuesta no se envió, porque ninguna herramienta dio esto en este turno: ${invented.join(', ')}. Consulta la herramienta que lo sabe, o escribe la respuesta de nuevo sin eso.`,
        };
  }

  /** The answer cannot be sent, but the cart may already remember that the summary was read. */
  private replace(reason: Problem['reason'] | 'rounds_limit'): AgentOutcome {
    this.logger.warn('La respuesta del modelo se reemplazó', { ...this.fields(), reason });
    const text = this.session.summary === null ? NOT_SURE : this.withSummary(SUMMARY_ALONE);
    return this.finish({ kind: 'reply', text }, true);
  }

  /** The summary goes complete and once, also if the model copied it (F-04). */
  private withSummary(text: string): string {
    const { summary } = this.session;
    if (summary === null) {
      return text;
    }
    const own = text.replaceAll(summary, '').trim();
    const both = own === '' ? summary : `${own}\n\n${summary}`;
    return both.length > MESSAGE_TEXT_LIMIT ? summary : both;
  }

  private finish(ending: TurnEnding, stalled: boolean): AgentOutcome {
    this.logger.info('El agente respondió', { ...this.fields(), status: ending.kind });
    const { changes } = this.session;
    return { outcome: 'finished', ending, changes, stalled, ...this.spent() };
  }

  private fail(): AgentOutcome {
    this.logger.warn('El agente no pudo responder', this.fields());
    return { outcome: 'failed', ...this.spent() };
  }

  spent(): SpentTokens {
    const { inputTokens, outputTokens } = this.usage;
    return { tokens: inputTokens + outputTokens, outputTokens };
  }

  private reportTool({ name }: ToolCall, { ok }: ToolOutcome): void {
    this.logger.debug('El agente usó una herramienta', {
      ...this.ids(),
      // The model may invent the name.
      tool: isToolName(name) ? name : 'unknown',
      status: ok ? 'done' : 'refused',
    });
  }

  private ids(): LogFields {
    const { restaurant, conversationId, turnId } = this.turn;
    return { restaurant_id: restaurant.id, conversation_id: conversationId, turn_id: turnId };
  }

  private fields(): LogFields {
    return {
      ...this.ids(),
      count: this.rounds,
      input_tokens: this.usage.inputTokens,
      output_tokens: this.usage.outputTokens,
    };
  }
}

function isLate({ deadline }: AgentTurn): boolean {
  return deadline.remainingMs(1) === 0;
}

/** Only what is not between the marks was written by us. */
function messagesOf(turn: AgentTurn, cart: string): ModelMessage[] {
  return [
    ...turn.history.map(({ author, text }) =>
      author === 'customer' ? ofCustomer(text) : ofRestaurant(text),
    ),
    { role: 'user', text: `Así está el carrito al empezar este turno: ${cart}${closedNote(turn)}` },
    ...turn.messages.map(ofCustomer),
  ];
}

function ofCustomer(text: string): ModelMessage {
  return { role: 'user', text: fromCustomer(text) };
}

/** Of the bot or of a person: the customer reads both in the same chat. */
function ofRestaurant(text: string): ModelMessage {
  return { role: 'assistant', text, toolCalls: [] };
}

function closedNote({ acceptsOrders }: AgentTurn): string {
  return acceptsOrders
    ? ''
    : '\nEl restaurante está cerrado: puedes informar o cancelar un pedido, pero no tomar ni cambiar ninguno.';
}
