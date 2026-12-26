import type { ExternalResult, TimeLimited } from '../external/external-result.js';

export interface TextMessage extends TimeLimited {
  /** The number of the restaurant, as Meta identifies it. */
  phoneNumberId: string;
  accessToken: string;
  /** Phone of the customer, with the country code and only digits. */
  to: string;
  text: string;
}

export interface MediaRequest extends TimeLimited {
  mediaId: string;
  accessToken: string;
}

export interface MediaFile {
  content: Uint8Array;
  mimeType: string;
}

/** What we ask of Meta. Only the outbox sends messages. */
export abstract class WhatsAppClient {
  /** Meta charges for each message. Returns the id that the delivery statuses will name. */
  abstract sendText(message: TextMessage): Promise<ExternalResult<{ messageId: string }>>;

  /** The voice note or the image that a customer sent. */
  abstract downloadMedia(request: MediaRequest): Promise<ExternalResult<MediaFile>>;
}
