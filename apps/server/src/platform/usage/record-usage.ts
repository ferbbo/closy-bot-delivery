import type { RestaurantContext } from '../database/database.js';

export interface Usage {
  /** Tokens that the model of the agent read, and the ones it wrote. */
  inputTokens?: number;
  outputTokens?: number;
  /** Of a voice note that was transcribed. */
  audioSeconds?: number;
}

/**
 * Leaves written what a conversation spent on providers, in the transaction of whoever spent it. It
 * only adds: no tool of the agent reads it, and a turn that failed is paid like any other. A turn
 * counts once: closing it may be written although whoever closed it never heard so.
 */
export async function recordUsage(
  { tx, restaurantId }: RestaurantContext,
  {
    conversationId,
    turnId,
    at,
    inputTokens = 0,
    outputTokens = 0,
    audioSeconds = 0,
  }: Usage & { conversationId: string; turnId?: string; at: Date },
): Promise<void> {
  if (inputTokens === 0 && outputTokens === 0 && audioSeconds === 0) {
    return;
  }
  await tx.usageEntry.createMany({
    data: {
      restaurantId,
      conversationId,
      turnId: turnId ?? null,
      inputTokens,
      outputTokens,
      audioSeconds,
      createdAt: at,
    },
    skipDuplicates: true,
  });
}
