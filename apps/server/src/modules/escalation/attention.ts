import type { ConversationMode } from '../../platform/database/generated/enums.js';
import { SafeError } from '../../platform/logging/safe-error.js';
import type { Attention } from './escalation.js';
import { escalationReasonSchema } from './escalation-reason.js';

/** Who attends a conversation, from its row. */
export function attentionFrom({
  mode,
  escalationReason,
  assignedStaffUserId,
}: {
  mode: ConversationMode;
  escalationReason: string | null;
  assignedStaffUserId: string | null;
}): Attention {
  if (mode === 'bot') {
    return { mode: 'bot' };
  }
  const reason = escalationReasonSchema.nullable().safeParse(escalationReason);
  if (!reason.success) {
    throw new SafeError('La conversación tiene un motivo de escalamiento desconocido');
  }
  return { mode: 'human', reason: reason.data, staffUserId: assignedStaffUserId };
}
