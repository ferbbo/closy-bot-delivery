import { randomUUID } from 'node:crypto';

import type { ExternalResult } from '../external/external-result.js';
import { FakeCalls } from '../external/fake-calls.js';
import { fakeVoiceNote } from './fake-voice-note.js';
import {
  type MediaFile,
  type MediaRequest,
  type TextMessage,
  WhatsAppClient,
} from './whatsapp-client.js';

export class FakeWhatsAppClient extends WhatsAppClient {
  // Unique also after a restart: in local development the database keeps them.
  readonly sends = new FakeCalls<TextMessage, { messageId: string }>(() => ({
    messageId: `wamid.FAKE_${randomUUID()}`,
  }));

  readonly downloads = new FakeCalls<MediaRequest, MediaFile>(() => ({
    content: fakeVoiceNote({ seconds: 5 }),
    mimeType: 'audio/ogg; codecs=opus',
  }));

  sendText(message: TextMessage): Promise<ExternalResult<{ messageId: string }>> {
    return this.sends.receive(message);
  }

  downloadMedia(request: MediaRequest): Promise<ExternalResult<MediaFile>> {
    return this.downloads.receive(request);
  }
}
