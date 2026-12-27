import {
  type FileRequest,
  type ImageOutcome,
  InboundMedia,
  type VoiceNoteOutcome,
} from './inbound-media.js';

/** In memory: it does not write the text in the message. */
export class FakeInboundMedia extends InboundMedia {
  /** The messages that it really transcribed, in order. */
  readonly transcribed: string[] = [];
  /** What each voice note says, by message. An empty text has no words. */
  readonly texts = new Map<string, string>();
  private readonly voiceNotes: VoiceNoteOutcome[] = [];
  private readonly images: ImageOutcome[] = [];

  /** For the voice notes that have no text yet. */
  transcribeNext(...outcomes: VoiceNoteOutcome[]): void {
    this.voiceNotes.push(...outcomes);
  }

  keepNext(...outcomes: ImageOutcome[]): void {
    this.images.push(...outcomes);
  }

  transcribe({ messageId, deadline }: FileRequest): Promise<VoiceNoteOutcome> {
    const known = this.texts.get(messageId);
    if (known !== undefined) {
      return Promise.resolve(heard(known));
    }
    if (deadline.remainingMs(1) === 0) {
      return Promise.resolve({ outcome: 'failed' });
    }
    const outcome = this.voiceNotes.shift() ?? heard('Transcripción de prueba');
    if (outcome.outcome === 'transcribed' || outcome.outcome === 'not_understood') {
      this.transcribed.push(messageId);
      this.texts.set(messageId, 'text' in outcome ? outcome.text : '');
    }
    return Promise.resolve(outcome);
  }

  keepImage({ restaurantId, messageId, deadline }: FileRequest): Promise<ImageOutcome> {
    if (deadline.remainingMs(1) === 0) {
      return Promise.resolve({ outcome: 'failed' });
    }
    return Promise.resolve(
      this.images.shift() ?? {
        outcome: 'kept',
        mediaKey: `restaurantes/${restaurantId}/${messageId}.jpg`,
      },
    );
  }
}

function heard(text: string): VoiceNoteOutcome {
  return text === '' ? { outcome: 'not_understood' } : { outcome: 'transcribed', text };
}
