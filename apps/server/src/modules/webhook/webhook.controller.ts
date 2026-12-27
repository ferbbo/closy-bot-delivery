import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';

import { APP_CONFIG, type AppConfig } from '../../platform/config/app-config.js';
import { AppLogger } from '../../platform/logging/app-logger.js';
import { isSignedByMeta } from '../../platform/whatsapp/webhook-signature.js';
import { WebhookReceiver } from './webhook-receiver.js';
import { readWebhook } from './webhook-payload.js';

const verificationSchema = z.object({
  'hub.mode': z.literal('subscribe'),
  'hub.verify_token': z.string(),
  'hub.challenge': z.string(),
});

/** One address for every restaurant: the number that received the message tells which one it is. */
@Controller('webhooks/whatsapp')
export class WebhookController {
  private readonly logger: AppLogger;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly receiver: WebhookReceiver,
    logger: AppLogger,
  ) {
    this.logger = logger.for(WebhookController.name);
  }

  /** Meta calls it once, when the webhook is registered. */
  @Get()
  @Header('content-type', 'text/plain')
  verify(@Query() query: unknown): string {
    const expected = this.config.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    const received = verificationSchema.safeParse(query);
    if (
      expected === undefined ||
      !received.success ||
      !isSameText(received.data['hub.verify_token'], expected)
    ) {
      this.logger.warn('Verificación del webhook rechazada');
      throw new ForbiddenException();
    }
    return received.data['hub.challenge'];
  }

  /** Any answer other than 200 makes Meta send the same webhook again, for days. */
  @Post()
  @HttpCode(200)
  async receive(@Req() request: RawBodyRequest<IncomingMessage>): Promise<void> {
    const appSecret = this.config.WHATSAPP_APP_SECRET;
    const signature = request.headers['x-hub-signature-256'];
    if (
      appSecret === undefined ||
      request.rawBody === undefined ||
      !isSignedByMeta(request.rawBody, signature?.toString(), appSecret)
    ) {
      this.logger.warn('Webhook rechazado: la firma no es de Meta');
      throw new UnauthorizedException();
    }
    const { body } = request as { body?: unknown };
    if ((await this.receiver.receive(readWebhook(body))) === 'incomplete') {
      throw new ServiceUnavailableException();
    }
  }
}

/** Compares the hashes, which always have the same length, so the time says nothing of the token. */
function isSameText(one: string, other: string): boolean {
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(one), hash(other));
}
