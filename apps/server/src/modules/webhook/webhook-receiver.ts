import { Injectable } from '@nestjs/common';

import { PanelAlerts } from '../../platform/alerts/panel-alerts.js';
import { Database, type RestaurantContext } from '../../platform/database/database.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { Outbox } from '../outbox/outbox.js';
import { MessageInbox } from './message-inbox.js';
import type { InboundMessage, NumberEvents, SkipReason, WebhookEvents } from './webhook-payload.js';

/** Each message and each status goes in its own transaction: one that fails does not undo others. */
@Injectable()
export class WebhookReceiver {
  private readonly logger: AppLogger;

  constructor(
    private readonly database: Database,
    private readonly inbox: MessageInbox,
    private readonly outbox: Outbox,
    private readonly alerts: PanelAlerts,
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
    const waiting = new Set<string>();
    let complete = true;
    for (const event of numbers) {
      // One at a time, in the order of Meta: it is also the order of the conversation.
      complete = (await this.receiveOne(event, waiting)) && complete;
    }
    return complete ? 'complete' : 'incomplete';
  }

  /**
   * `waiting` has the customers with a message that failed in this webhook. Their next ones also
   * wait for Meta to repeat them: the bot must not answer the second one without the first.
   */
  private async receiveOne(event: NumberEvents, waiting: Set<string>): Promise<boolean> {
    const customerOf = ({ phone }: InboundMessage) => `${event.phoneNumberId} ${phone}`;
    let restaurantId: string | undefined;
    const found = await this.attempt(undefined, async () => {
      restaurantId = await this.database.findRestaurantByPhoneNumberId(event.phoneNumberId);
    });
    if (!found) {
      event.messages.forEach((message) => waiting.add(customerOf(message)));
      return false;
    }
    if (restaurantId === undefined) {
      // Repeating it would not help: no restaurant can keep it.
      this.logger.error('Llegó un webhook para un número que no es de ningún restaurante', {
        reason: 'unknown_number',
        count: event.messages.length + event.statuses.length + event.skipped.length,
      });
      return true;
    }
    const inRestaurant = restaurantId;
    this.reportSkipped(inRestaurant, event.skipped);

    let complete = true;
    for (const message of event.messages) {
      const customer = customerOf(message);
      const stored =
        !waiting.has(customer) &&
        (await this.attempt(inRestaurant, () =>
          this.database.withRestaurant(inRestaurant, (context) => this.store(context, message)),
        ));
      if (!stored) {
        waiting.add(customer);
        complete = false;
      }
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

  /** The alert goes out with the message, whoever attends the conversation. */
  private async store(context: RestaurantContext, message: InboundMessage): Promise<void> {
    const result = await this.inbox.store(context, message);
    if (result.outcome === 'stored') {
      const { conversationId } = result;
      await this.alerts.publish(context, { kind: 'customer_message_received', conversationId });
    }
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
