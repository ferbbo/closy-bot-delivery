import type { ExternalResult } from '../external/external-result.js';
import { FakeCalls } from '../external/fake-calls.js';
import { Bucket, type StoredFile } from './bucket.js';

export class FakeBucket extends Bucket {
  readonly origin = 'https://bucket.test';

  /** What was saved, by key. */
  readonly files = new Map<string, Pick<StoredFile, 'content' | 'contentType'>>();

  readonly puts = new FakeCalls<StoredFile, void>(({ key, content, contentType }) => {
    this.files.set(key, { content, contentType });
  });

  protected put(file: StoredFile): Promise<ExternalResult<void>> {
    return this.puts.receive(file);
  }

  protected sign(key: string, expiresInSeconds: number): Promise<string> {
    return Promise.resolve(`${this.origin}/${key}?expires=${expiresInSeconds.toString()}`);
  }
}
