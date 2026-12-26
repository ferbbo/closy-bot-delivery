import type { ExternalResult } from '../external/external-result.js';
import { FakeCalls } from '../external/fake-calls.js';
import {
  type MediaFile,
  type MediaRequest,
  type TextMessage,
  WhatsAppClient,
} from './whatsapp-client.js';

export class FakeWhatsAppClient extends WhatsAppClient {
  private sent = 0;

  readonly sends = new FakeCalls<TextMessage, { messageId: string }>(() => {
    this.sent += 1;
    return { messageId: `wamid.FAKE_${this.sent.toString()}` };
  });

  readonly downloads = new FakeCalls<MediaRequest, MediaFile>(() => ({
    content: new TextEncoder().encode('OggS'),
    mimeType: 'audio/ogg; codecs=opus',
  }));

  sendText(message: TextMessage): Promise<ExternalResult<{ messageId: string }>> {
    return this.sends.receive(message);
  }

  downloadMedia(request: MediaRequest): Promise<ExternalResult<MediaFile>> {
    return this.downloads.receive(request);
  }
}
