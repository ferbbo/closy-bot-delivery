import { setTimeout as sleep } from 'node:timers/promises';

import { Injectable } from '@nestjs/common';

import {
  OUTBOX_MARK_RETRY_DELAYS_MS,
  OUTBOX_RETRY_DELAYS_MS,
  WHATSAPP_SEND_LIMIT_MS,
} from '../../platform/config/limits.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { AccessTokenVault } from '../../platform/whatsapp/access-token-vault.js';
import { WhatsAppClient } from '../../platform/whatsapp/whatsapp-client.js';
import { type ClaimedMessage, OutboxQueue } from './outbox-queue.js';

/** The first attempt and one after each wait. */
const MAXIMUM_ATTEMPTS = OUTBOX_RETRY_DELAYS_MS.length + 1;

/** The only place that sends messages of WhatsApp. */
@Injectable()
export class OutboxSender {
  private readonly logger: AppLogger;

  constructor(
    private readonly queue: OutboxQueue,
    private readonly whatsapp: WhatsAppClient,
    private readonly vault: AccessTokenVault,
    logger: AppLogger,
  ) {
    this.logger = logger.for(OutboxSender.name);
  }

  /** One call to Meta, with no transaction open, and then its result in the queue. */
  async deliver(message: ClaimedMessage): Promise<void> {
    if (message.attempt > MAXIMUM_ATTEMPTS) {
      // Every attempt was cut off before it could write its result.
      await this.fail(message, 'interrupted');
      return;
    }
    const accessToken = this.vault.open(message.restaurantId, message.sealedAccessToken);
    if (accessToken === undefined) {
      await this.fail(message, 'missing_access_token');
      return;
    }
    const { phoneNumberId, to, text } = message;
    const result = await this.whatsapp.sendText({
      phoneNumberId,
      accessToken,
      to,
      text,
      timeoutMs: WHATSAPP_SEND_LIMIT_MS,
    });
    if (result.ok) {
      const marked = await this.markSent(message, result.value.messageId);
      if (marked) {
        this.logger.info('Mensaje enviado', fieldsOf(message));
      } else {
        this.logger.warn('Meta aceptó un mensaje que otro emisor ya cerró', fieldsOf(message));
      }
      return;
    }
    if (result.failure.reason === 'rejected') {
      await this.fail(message, result.failure.code);
      return;
    }
    await this.retry(message, result.failure.reason);
  }

  private async markSent(message: ClaimedMessage, whatsappMessageId: string): Promise<boolean> {
    for (const delay of OUTBOX_MARK_RETRY_DELAYS_MS) {
      try {
        return await this.queue.markSent(message, whatsappMessageId);
      } catch (error) {
        this.logger.warn('No se pudo guardar un envío: se insiste', fieldsOf(message), error);
        await sleep(delay);
      }
    }
    return this.queue.markSent(message, whatsappMessageId);
  }

  private async retry(message: ClaimedMessage, reason: string): Promise<void> {
    const delay = OUTBOX_RETRY_DELAYS_MS[message.attempt - 1];
    if (delay === undefined) {
      await this.fail(message, reason);
    } else if (await this.queue.retryLater(message, reason, delay)) {
      this.logger.warn('Un mensaje no salió: se intentará de nuevo', {
        ...fieldsOf(message),
        reason,
      });
    }
  }

  private async fail(message: ClaimedMessage, reason: string): Promise<void> {
    if (await this.queue.fail(message, reason)) {
      this.logger.error('Un mensaje no se pudo enviar', { ...fieldsOf(message), reason });
    }
  }
}

function fieldsOf(message: ClaimedMessage) {
  return {
    restaurant_id: message.restaurantId,
    conversation_id: message.conversationId,
    outbox_message_id: message.outboxMessageId,
    attempt: message.attempt,
  };
}
