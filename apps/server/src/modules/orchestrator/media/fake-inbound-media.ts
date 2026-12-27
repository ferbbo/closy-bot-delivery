import {
  type FileRequest,
  type ImageOutcome,
  InboundMedia,
  type MediaProblem,
  type VoiceNoteOutcome,
} from './inbound-media.js';

type Content = Exclude<VoiceNoteOutcome, MediaProblem>;

/** In memory: every voice note says the same, unless the test decides it. */
export class FakeInboundMedia extends InboundMedia {
  /** The messages that it transcribed, in order: each one was paid for. */
  readonly transcribed: string[] = [];
  private readonly contents = new Map<string, Content>();
  private readonly problems: MediaProblem[] = [];

  /** What there is in the voice note of that message. It is the same each time it is asked for. */
  setVoiceNote(messageId: string, content: Content): void {
    this.contents.set(messageId, content);
  }

  /** For the next requests, of a voice note or of an image. */
  failNext(...problems: MediaProblem[]): void {
    this.problems.push(...problems);
  }

  /** What the real one would have written in the message. Null if it did not transcribe it. */
  textOf(messageId: string): string | null {
    if (!this.transcribed.includes(messageId)) {
      return null;
    }
    const content = this.contentOf(messageId);
    return content.outcome === 'transcribed' ? content.text : '';
  }

  transcribe({ messageId, deadline }: FileRequest): Promise<VoiceNoteOutcome> {
    const content = this.contentOf(messageId);
    if (this.transcribed.includes(messageId)) {
      return Promise.resolve(content);
    }
    const problem = this.problemOf(deadline);
    if (problem) {
      return Promise.resolve(problem);
    }
    if (content.outcome !== 'too_long') {
      this.transcribed.push(messageId);
    }
    return Promise.resolve(content);
  }

  keepImage({ restaurantId, messageId, deadline }: FileRequest): Promise<ImageOutcome> {
    return Promise.resolve(
      this.problemOf(deadline) ?? {
        outcome: 'kept',
        mediaKey: `restaurantes/${restaurantId}/${messageId}.jpg`,
      },
    );
  }

  private contentOf(messageId: string): Content {
    return (
      this.contents.get(messageId) ?? { outcome: 'transcribed', text: 'Transcripción de prueba' }
    );
  }

  private problemOf(deadline: FileRequest['deadline']): MediaProblem | undefined {
    const problem = this.problems.shift();
    return deadline.remainingMs(1) === 0 ? { outcome: 'failed' } : problem;
  }
}
