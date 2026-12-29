import { isIP } from 'node:net';

import type { Clock } from '../clock/clock.js';
import type { ExternalResult } from '../external/external-result.js';
import { callHttp, failureOfStatus } from '../external/http-call.js';
import { type BucketKeys, signHeaders, signUrl } from './aws-signature.js';
import { Bucket, type StoredFile } from './bucket.js';

export interface S3BucketOptions extends BucketKeys {
  /** The address of the provider, without the name of the bucket. */
  endpoint: string;
  name: string;
}

/** Any bucket compatible with S3. */
export class S3Bucket extends Bucket {
  readonly origin: string;
  private readonly baseUrl: string;

  constructor(
    private readonly options: S3BucketOptions,
    /** The bucket refuses a signature that is some minutes away from its own time. */
    private readonly clock: Clock,
  ) {
    super();
    this.baseUrl = addressOf(options);
    this.origin = new URL(this.baseUrl).origin;
  }

  protected async put({
    key,
    content,
    contentType,
    timeoutMs,
  }: StoredFile): Promise<ExternalResult<void>> {
    const url = this.urlOf(key);
    const headers = signHeaders(
      { method: 'PUT', url, headers: { 'Content-Type': contentType }, content },
      this.options,
      this.clock.now(),
    );
    const result = await callHttp(url.href, {
      method: 'PUT',
      headers,
      body: new Uint8Array(content),
      timeoutMs,
    });
    if (!result.ok) {
      return result;
    }
    const { status } = result.value;
    return status >= 200 && status <= 299
      ? { ok: true, value: undefined }
      : { ok: false, failure: failureOfStatus(status) };
  }

  protected sign(key: string, expiresInSeconds: number): Promise<string> {
    return Promise.resolve(
      signUrl(this.urlOf(key), expiresInSeconds, this.options, this.clock.now()),
    );
  }

  private urlOf(key: string): URL {
    return new URL(`${this.baseUrl}/${key}`);
  }
}

/** The bucket goes in the name of the server, or in the path when that is only an IP (D-115). */
function addressOf({ endpoint, name }: S3BucketOptions): string {
  const { protocol, host, hostname, pathname } = new URL(endpoint);
  const path = pathname.replace(/\/+$/, '');
  return isIP(hostname.replace(/^\[|\]$/g, '')) === 0
    ? `${protocol}//${name}.${host}${path}`
    : `${protocol}//${host}${path}/${name}`;
}
