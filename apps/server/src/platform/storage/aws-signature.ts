import { createHash, createHmac } from 'node:crypto';

export interface BucketKeys {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface RequestToSign {
  method: 'GET' | 'PUT';
  /** Its path has to be encoded already, as `URL` leaves it. */
  url: URL;
  headers: Record<string, string>;
  content: Uint8Array;
}

const ALGORITHM = 'AWS4-HMAC-SHA256';

/**
 * The version 4 of the signature of AWS, which every bucket compatible with S3 understands (D-105).
 * Returns the headers to send: the ones received and the ones of the signature.
 * https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
 */
export function signHeaders(
  { method, url, headers, content }: RequestToSign,
  keys: BucketKeys,
  at: Date,
): Record<string, string> {
  const contentHash = sha256(content);
  const sent = {
    ...headers,
    'x-amz-content-sha256': contentHash,
    'x-amz-date': timestampOf(at),
  };
  // `fetch` adds the host by itself.
  const signed = Object.entries({ ...sent, host: url.host })
    .map(([name, value]) => ({ name: name.toLowerCase(), value: value.trim() }))
    .sort((one, other) => (one.name < other.name ? -1 : 1));
  const names = signed.map(({ name }) => name).join(';');
  const signature = signatureOf(
    [
      method,
      url.pathname,
      '',
      ...signed.map(({ name, value }) => `${name}:${value}`),
      '',
      names,
      contentHash,
    ],
    keys,
    at,
  );
  return {
    ...sent,
    Authorization: `${ALGORITHM} Credential=${keys.accessKeyId}/${scopeOf(keys, at)}, SignedHeaders=${names}, Signature=${signature}`,
  };
}

/**
 * A link that opens the file until it expires, without any header.
 * https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
 */
export function signUrl(url: URL, expiresInSeconds: number, keys: BucketKeys, at: Date): string {
  // Already in alphabetical order, as the signature needs them.
  const query = [
    `X-Amz-Algorithm=${ALGORITHM}`,
    `X-Amz-Credential=${encodeURIComponent(`${keys.accessKeyId}/${scopeOf(keys, at)}`)}`,
    `X-Amz-Date=${timestampOf(at)}`,
    `X-Amz-Expires=${expiresInSeconds.toString()}`,
    'X-Amz-SignedHeaders=host',
  ].join('&');
  const signature = signatureOf(
    ['GET', url.pathname, query, `host:${url.host}`, '', 'host', 'UNSIGNED-PAYLOAD'],
    keys,
    at,
  );
  return `${url.origin}${url.pathname}?${query}&X-Amz-Signature=${signature}`;
}

function signatureOf(canonicalRequest: string[], keys: BucketKeys, at: Date): string {
  const text = [
    ALGORITHM,
    timestampOf(at),
    scopeOf(keys, at),
    sha256(canonicalRequest.join('\n')),
  ].join('\n');
  const key = scopeOf(keys, at)
    .split('/')
    .reduce<string | Buffer>((secret, part) => hmac(secret, part), `AWS4${keys.secretAccessKey}`);
  return hmac(key, text).toString('hex');
}

/** What the signature is valid for: a day, a region and this service. */
function scopeOf({ region }: BucketKeys, at: Date): string {
  return `${timestampOf(at).slice(0, 8)}/${region}/s3/aws4_request`;
}

/** As in `20261228T003000Z`. */
function timestampOf(at: Date): string {
  return at.toISOString().replace(/[-:]|\.\d+/g, '');
}

function hmac(key: string | Buffer, text: string): Buffer {
  return createHmac('sha256', key).update(text).digest();
}

function sha256(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}
