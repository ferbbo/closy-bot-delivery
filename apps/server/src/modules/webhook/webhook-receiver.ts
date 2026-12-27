import { Injectable } from '@nestjs/common';

import { Database } from '../../platform/database/database.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { Outbox } from '../outbox/outbox.js';
import { MessageInbox } from './message-inbox.js';
import type { NumberEvents, SkipReason, WebhookEvents } from './webhook-payload.js';

/** Each message and each status goes in its own transaction: one that fails does not undo others. */
@Injectable()
export class WebhookReceiver {
  private readonly logger: AppLogger;

  constructor(
    private readonly database: Database,
    private readonly inbox: MessageInbox,
    private readonly outbox: Outbox,
    logger: AppLogger,
  ) {
    this.logger = logger.for(WebhookReceiver.name);
  }

  /** `incomplete` if something must be sent again. What did enter is not repeated. */
  async receive({ numbers, unreadable }: WebhookEvents): Promise<'complete' | 'incomplete'> {
    if (unreadable > 0) {
      this.logger.error('Llegó un webhook de Meta que no se entiende', {
        reason: 'unreadable',
        count: unreadable,
      });
    }
    let complete = true;
    for (const event of numbers) {
      // One at a time, in the order of Meta: it is also the order of the conversation.
      complete = (await this.receiveOne(event)) && complete;
    }
    return complete ? 'complete' : 'incomplete';
  }

  private async receiveOne(event: NumberEvents): Promise<boolean> {
    let restaurantId: string | undefined;
    const found = await this.attempt(undefined, async () => {
      restaurantId = await this.database.findRestaurantByPhoneNumberId(event.phoneNumberId);
    });
    if (!found) {
      return false;
    }
    if (restaurantId === undefined) {
      // Repeating it would not help: no restaurant can keep it.
      this.logger.error('Llegó un webhook para un número que no es de ningún restaurante', {
        reason: 'unknown_number',
        count: event.messages.length,
      });
      return true;
    }
    const inRestaurant = restaurantId;
    this.reportSkipped(inRestaurant, event.skipped);

    let complete = true;
    for (const message of event.messages) {
      const stored = await this.attempt(inRestaurant, () =>
        this.database.withRestaurant(inRestaurant, (context) => this.inbox.store(context, message)),
      );
      complete = stored && complete;
    }
    for (const status of event.statuses) {
      const recorded = await this.attempt(inRestaurant, () =>
        this.database.withRestaurant(inRestaurant, (context) =>
          this.outbox.recordDeliveryStatus(context, status),
        ),
      );
      complete = recorded && complete;
    }
    return complete;
  }

  private async attempt(
    restaurantId: string | undefined,
    work: () => Promise<unknown>,
  ): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      this.logger.error(
        'No se pudo guardar un evento de WhatsApp: Meta lo enviará de nuevo',
        { restaurant_id: restaurantId },
        error,
      );
      return false;
    }
  }

  private reportSkipped(restaurantId: string, reasons: readonly SkipReason[]): void {
    for (const reason of reasons) {
      const fields = { restaurant_id: restaurantId, reason };
      if (reason === 'missing_phone' || reason === 'invalid') {
        this.logger.error('Un evento de WhatsApp no se pudo atender', fields);
      } else {
        this.logger.debug('Un evento de WhatsApp no necesita atención', fields);
      }
    }
  }
}
