import { Inject, Injectable, Optional } from '@nestjs/common';

import { THREAD_PAGE_SIZE } from '../../platform/config/limits.js';
import type { RestaurantContext } from '../../platform/database/database.js';
import { Prisma } from '../../platform/database/generated/client.js';
import type { ConversationMode } from '../../platform/database/generated/enums.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import { Bucket } from '../../platform/storage/bucket.js';
import { attentionFrom } from './attention.js';
import {
  Conversations,
  type ConversationSummary,
  type ThreadMessage,
  type ThreadPage,
} from './conversations.js';
import type { Attention } from './escalation.js';
import { escalationReasonSchema } from './escalation-reason.js';

/** Enough to open a file from the panel, which asks for a new link each time (D-97). */
const FILE_LINK_SECONDS = 300;

interface SummaryRow {
  id: string;
  mode: ConversationMode;
  escalationReason: string | null;
  assignedStaffUserId: string | null;
  isOpen: boolean;
  lastCustomerMessageAt: Date | null;
  customerId: string;
  customerName: string | null;
  customerPhone: string;
  lastMessageId: string | null;
  isUnreachable: boolean;
}

@Injectable()
export class PostgresConversations extends Conversations {
  private readonly logger: AppLogger;

  constructor(
    logger: AppLogger,
    /** `StorageModule` provides it. Without one, asking for a stored file fails (D-96). */
    @Optional() @Inject(Bucket) private readonly bucket?: Bucket,
  ) {
    super();
    this.logger = logger.for(PostgresConversations.name);
  }

  listForPanel(context: RestaurantContext): Promise<ConversationSummary[]> {
    return this.summaries(
      context,
      Prisma.sql`c.closed_at IS NULL AND (c.mode = 'human' OR sent.status = 'failed')`,
    );
  }

  async get(
    context: RestaurantContext,
    conversationId: string,
  ): Promise<ConversationSummary | null> {
    const [summary] = await this.summaries(context, Prisma.sql`c.id = ${conversationId}::uuid`);
    return summary ?? null;
  }

  async thread(
    context: RestaurantContext,
    conversationId: string,
    options?: { before: string },
  ): Promise<ThreadPage | null> {
    const { tx, restaurantId } = context;
    const start = options
      ? await tx.message.findFirst({
          where: { restaurantId, conversationId, id: options.before },
          select: { sequence: true },
        })
      : await tx.conversation.findFirst({
          where: { restaurantId, id: conversationId },
          select: { id: true },
        });
    if (!start) {
      return null;
    }
    // One more than a page tells if there are older ones.
    const newestFirst = await this.messages(
      context,
      { conversationId, ...('sequence' in start && { sequence: { lt: start.sequence } }) },
      THREAD_PAGE_SIZE + 1,
    );
    return {
      messages: newestFirst.slice(0, THREAD_PAGE_SIZE).reverse(),
      hasOlder: newestFirst.length > THREAD_PAGE_SIZE,
    };
  }

  async fileUrl({ tx, restaurantId }: RestaurantContext, messageId: string) {
    const message = await tx.message.findFirst({
      where: { restaurantId, id: messageId },
      select: { mediaKey: true, conversationId: true },
    });
    if (!message || message.mediaKey === null) {
      return null;
    }
    if (!this.bucket) {
      throw new SafeError('Ningún proceso tiene todavía un bucket conectado');
    }
    const url = await this.bucket.signedUrl({
      restaurantId,
      key: message.mediaKey,
      expiresInSeconds: FILE_LINK_SECONDS,
    });
    if (url === undefined) {
      this.logger.error('El archivo de un mensaje no es de su restaurante', {
        restaurant_id: restaurantId,
        conversation_id: message.conversationId,
      });
    }
    return url ?? null;
  }

  /** The ones that meet the condition, about `c` and the last thing `sent` to the customer. */
  private async summaries(
    context: RestaurantContext,
    condition: Prisma.Sql,
  ): Promise<ConversationSummary[]> {
    const { tx, restaurantId } = context;
    const rows = await tx.$queryRaw<SummaryRow[]>`
      SELECT c.id, c.mode, c.escalation_reason AS "escalationReason",
        c.assigned_staff_user_id AS "assignedStaffUserId", c.closed_at IS NULL AS "isOpen",
        c.last_customer_message_at AS "lastCustomerMessageAt",
        u.id AS "customerId", u.name AS "customerName", u.phone AS "customerPhone",
        newest.id AS "lastMessageId", COALESCE(sent.status = 'failed', false) AS "isUnreachable"
      FROM conversations c
      JOIN customers u ON u.restaurant_id = c.restaurant_id AND u.id = c.customer_id
      LEFT JOIN LATERAL (
        SELECT m.id, m.sequence FROM messages m
        WHERE m.restaurant_id = c.restaurant_id AND m.conversation_id = c.id
        ORDER BY m.sequence DESC LIMIT 1
      ) newest ON true
      LEFT JOIN LATERAL (
        SELECT o.status FROM outbox_messages o
        WHERE o.restaurant_id = c.restaurant_id AND o.conversation_id = c.id
        ORDER BY o.sequence DESC LIMIT 1
      ) sent ON true
      WHERE c.restaurant_id = ${restaurantId}::uuid AND ${condition}
      ORDER BY newest.sequence DESC NULLS LAST, c.id`;
    const lastIds = rows.flatMap(({ lastMessageId }) => lastMessageId ?? []);
    const lastMessages = await this.messages(context, { id: { in: lastIds } });
    const messageOf = new Map(lastMessages.map((message) => [message.id, message]));
    return rows.map((row) => ({
      id: row.id,
      customer: { id: row.customerId, name: row.customerName, phone: row.customerPhone },
      attention: this.attentionOf(context, row),
      isOpen: row.isOpen,
      lastCustomerMessageAt: row.lastCustomerMessageAt,
      lastMessage: messageOf.get(row.lastMessageId ?? '') ?? null,
      isUnreachable: row.isUnreachable,
    }));
  }

  /** Without its reason somebody still attends it; failing would hide all the others. */
  private attentionOf({ restaurantId }: RestaurantContext, row: SummaryRow): Attention {
    if (escalationReasonSchema.nullable().safeParse(row.escalationReason).success) {
      return attentionFrom(row);
    }
    this.logger.error('Una conversación tiene un motivo de escalamiento desconocido', {
      restaurant_id: restaurantId,
      conversation_id: row.id,
    });
    return attentionFrom({ ...row, escalationReason: null });
  }

  /** From the newest. */
  private async messages(
    { tx, restaurantId }: RestaurantContext,
    where: Prisma.MessageWhereInput,
    take?: number,
  ): Promise<ThreadMessage[]> {
    const rows = await tx.message.findMany({
      where: { ...where, restaurantId },
      orderBy: { sequence: 'desc' },
      ...(take !== undefined && { take }),
      select: {
        id: true,
        author: true,
        kind: true,
        text: true,
        createdAt: true,
        staffUserId: true,
        mediaKey: true,
        outboxMessage: { select: { status: true } },
      },
    });
    return rows.map(({ createdAt, mediaKey, outboxMessage, ...message }) => ({
      ...message,
      at: createdAt,
      delivery: outboxMessage?.status ?? null,
      hasFile: mediaKey !== null,
    }));
  }
}
