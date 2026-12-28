import {
  Body,
  ConflictException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';

import {
  Conversations,
  type ConversationSummary,
  type ThreadMessage,
  type ThreadPage,
} from '../../modules/escalation/conversations.js';
import {
  type Attention,
  Escalation,
  type StaffRequest,
} from '../../modules/escalation/escalation.js';
import { Orders } from '../../modules/orders/orders.js';
import { messageTextSchema, Outbox } from '../../modules/outbox/outbox.js';
import { Clock } from '../../platform/clock/clock.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import type { StaffSession } from '../access/panel-access.js';
import { CurrentStaff } from '../access/staff-guard.js';
import { PanelController } from '../http/panel-controller.js';
import { ValidPipe } from '../http/valid-pipe.js';
import { StaffNames } from '../staff-names/staff-names.js';
import type {
  AttentionView,
  ChatView,
  ConversationConflict,
  ConversationView,
  FileView,
  ThreadMessageView,
  ThreadPageView,
} from './api.js';

/** How long Meta delivers a free text after the last message of the customer (P-12). */
export const FREE_TEXT_MS = 24 * 60 * 60 * 1_000;

const idSchema = z.guid();
const pageSchema = z.object({ before: idSchema });

const attentionSchema = z.object({ mode: z.enum(['human', 'bot']) });

const messageSchema = z.object({
  /** One for each click, and the same one when it is sent again (T-38). */
  clickId: idSchema,
  // One of only invisible characters says nothing, and Meta refuses it.
  text: messageTextSchema.regex(/[^\s\p{C}]/u),
});

@PanelController('conversations')
export class ConversationsController {
  constructor(
    private readonly database: Database,
    private readonly conversations: Conversations,
    private readonly escalation: Escalation,
    private readonly outbox: Outbox,
    private readonly orders: Orders,
    private readonly staffNames: StaffNames,
    private readonly clock: Clock,
  ) {}

  /** The ones that need somebody, from the newest message. */
  @Get()
  list(@CurrentStaff() { restaurantId }: StaffSession): Promise<ConversationView[]> {
    return this.database.withRestaurant(restaurantId, async (context) =>
      this.viewsOf(context, await this.conversations.listForPanel(context)),
    );
  }

  /** Any conversation of the restaurant, also with the bot or closed. */
  @Get(':conversationId')
  chat(
    @CurrentStaff() { restaurantId }: StaffSession,
    @Param('conversationId', new ValidPipe(idSchema)) conversationId: string,
  ): Promise<ChatView> {
    return this.database.withRestaurant(restaurantId, (context) =>
      this.chatOf(context, conversationId),
    );
  }

  /** The messages just before one that was already read. */
  @Get(':conversationId/messages')
  older(
    @CurrentStaff() { restaurantId }: StaffSession,
    @Param('conversationId', new ValidPipe(idSchema)) conversationId: string,
    @Query(new ValidPipe(pageSchema)) { before }: z.infer<typeof pageSchema>,
  ): Promise<ThreadPageView> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const page = await this.conversations.thread(context, conversationId, { before });
      if (!page) {
        throw new NotFoundException();
      }
      return this.pageOf(context, page);
    });
  }

  /** Asked for each time an image or a voice note is opened, because its link expires (D-97). */
  @Get('files/:messageId')
  file(
    @CurrentStaff() { restaurantId }: StaffSession,
    @Param('messageId', new ValidPipe(idSchema)) messageId: string,
  ): Promise<FileView> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      const url = await this.conversations.fileUrl(context, messageId);
      if (url === null) {
        throw new NotFoundException();
      }
      return { url };
    });
  }

  /** Takes it, which pauses the bot, or gives it back. Asking for what already is does no harm. */
  @Put(':conversationId/attention')
  attend(
    @CurrentStaff() { restaurantId, staffUserId }: StaffSession,
    @Param('conversationId', new ValidPipe(idSchema)) conversationId: string,
    @Body(new ValidPipe(attentionSchema)) { mode }: z.infer<typeof attentionSchema>,
  ): Promise<ChatView> {
    const request = { conversationId, staffUserId };
    return this.database.withRestaurant(restaurantId, async (context) => {
      if (mode === 'human') {
        await this.take(context, request);
      } else if ((await this.escalation.release(context, request)).outcome === 'not_found') {
        throw await this.conflict(context, conversationId, 'closed');
      }
      return this.chatOf(context, conversationId);
    });
  }

  /**
   * Whoever writes has the conversation, so nobody writes while the bot attends (D-161). The click
   * decides if the message is new. Sent again, it also takes the conversation again: if another
   * person got it in between, that is a 409 even though the first message went out.
   */
  @Post(':conversationId/messages')
  @HttpCode(200)
  write(
    @CurrentStaff() { restaurantId, staffUserId }: StaffSession,
    @Param('conversationId', new ValidPipe(idSchema)) conversationId: string,
    @Body(new ValidPipe(messageSchema)) { clickId, text }: z.infer<typeof messageSchema>,
  ): Promise<ChatView> {
    return this.database.withRestaurant(restaurantId, async (context) => {
      await this.take(context, { conversationId, staffUserId });
      const origin = { kind: 'staff', staffUserId, clickId } as const;
      await this.outbox.enqueue(context, { conversationId, text, origin });
      return this.chatOf(context, conversationId);
    });
  }

  private async take(context: RestaurantContext, request: StaffRequest): Promise<void> {
    const { outcome } = await this.escalation.take(context, request);
    if (outcome !== 'taken') {
      const code = outcome === 'not_found' ? 'closed' : outcome;
      throw await this.conflict(context, request.conversationId, code);
    }
  }

  /** `Escalation` does not tell a closed conversation from one that does not exist: a 404 does. */
  private async conflict(
    context: RestaurantContext,
    conversationId: string,
    code: ConversationConflict['code'],
  ): Promise<ConflictException> {
    const body: ConversationConflict = { code, chat: await this.chatOf(context, conversationId) };
    return new ConflictException(body);
  }

  private async chatOf(context: RestaurantContext, conversationId: string): Promise<ChatView> {
    const summary = await this.conversations.get(context, conversationId);
    const page = summary && (await this.conversations.thread(context, conversationId));
    if (!page) {
      throw new NotFoundException();
    }
    const recent = await this.orders.listOfCustomer(context, summary.customer.id);
    const [conversation] = await this.viewsOf(context, [summary]);
    if (!conversation) {
      throw new SafeError('Falta la vista de una conversación');
    }
    return {
      conversation,
      thread: await this.pageOf(context, page),
      orders: recent
        .filter((order) => order.conversationId === conversationId)
        .map(({ id, code, status }) => ({ id, code, status })),
    };
  }

  private async pageOf(
    context: RestaurantContext,
    { messages, hasOlder }: ThreadPage,
  ): Promise<ThreadPageView> {
    const nameOf = await this.staffNames.of(context, messages.flatMap(writerOf));
    return { messages: messages.map((message) => messageViewOf(message, nameOf)), hasOlder };
  }

  private async viewsOf(
    context: RestaurantContext,
    summaries: ConversationSummary[],
  ): Promise<ConversationView[]> {
    const now = this.clock.now().getTime();
    const nameOf = await this.staffNames.of(context, summaries.flatMap(staffOf));
    return summaries.map((summary) => {
      const { id, customer, attention, isOpen, isUnreachable, lastMessage } = summary;
      const wroteAt = summary.lastCustomerMessageAt?.getTime();
      return {
        id,
        customer: { name: customer.name, phone: customer.phone },
        attention: attentionViewOf(attention, nameOf),
        isOpen,
        acceptsText: wroteAt !== undefined && now - wroteAt < FREE_TEXT_MS,
        isUnreachable,
        lastMessage: lastMessage && messageViewOf(lastMessage, nameOf),
      };
    });
  }
}

const writerOf = ({ staffUserId }: ThreadMessage): string[] =>
  staffUserId === null ? [] : [staffUserId];

const staffOf = ({ attention, lastMessage }: ConversationSummary): string[] => [
  ...(attention.mode === 'human' && attention.staffUserId !== null ? [attention.staffUserId] : []),
  ...(lastMessage ? writerOf(lastMessage) : []),
];

function attentionViewOf(
  attention: Attention,
  nameOf: (staffUserId: string) => string,
): AttentionView {
  if (attention.mode === 'bot') {
    return attention;
  }
  const { mode, reason, staffUserId } = attention;
  const staff = staffUserId === null ? null : { staffUserId, name: nameOf(staffUserId) };
  return { mode, reason, staff };
}

function messageViewOf(
  { at, staffUserId, ...message }: ThreadMessage,
  nameOf: (staffUserId: string) => string,
): ThreadMessageView {
  return {
    ...message,
    at: at.toISOString(),
    staffName: staffUserId === null ? null : nameOf(staffUserId),
  };
}
