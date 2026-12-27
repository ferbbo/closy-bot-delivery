import type { ExternalFailure, ExternalResult, TimeLimited } from './external-result.js';

export interface HttpRequest extends TimeLimited {
  method?: 'GET' | 'POST' | 'PUT';
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer> | FormData;
  /** For files: more than this is refused as `too_large`, without reading the rest. */
  maximumBytes?: number;
}

export interface HttpAnswer {
  status: number;
  contentType: string | null;
  body: Uint8Array;
}

/**
 * The only way to call an external service over HTTP. Any status is an answer: whoever calls reads
 * the error of its provider, and uses `failureOfStatus` when there is none.
 */
export async function callHttp(
  url: string,
  { timeoutMs, maximumBytes = Infinity, ...request }: HttpRequest,
): Promise<ExternalResult<HttpAnswer>> {
  if (timeoutMs <= 0) {
    return { ok: false, failure: { reason: 'timeout' } };
  }
  // It also covers reading the answer.
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    // Following a redirect would turn a POST into a GET.
    const response = await fetch(url, { ...request, redirect: 'error', signal });
    const body = await readUpTo(response, maximumBytes);
    return body
      ? {
          ok: true,
          value: {
            status: response.status,
            contentType: response.headers.get('Content-Type'),
            body,
          },
        }
      : { ok: false, failure: { reason: 'rejected', code: 'too_large' } };
  } catch {
    return { ok: false, failure: { reason: signal.aborted ? 'timeout' : 'unavailable' } };
  }
}

/** Undefined if it is not JSON. Whoever calls validates it against a schema. */
export function readJson({ body }: HttpAnswer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

/** What an error status means when the provider does not say more. */
export function failureOfStatus(status: number): ExternalFailure {
  if (status === 429) {
    return { reason: 'rate_limited' };
  }
  return status >= 500
    ? { reason: 'unavailable' }
    : { reason: 'rejected', code: `http_${status.toString()}` };
}

/** Undefined if it is larger. It does not trust the size that the answer announces. */
async function readUpTo(response: Response, maximumBytes: number): Promise<Uint8Array | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const stream: AsyncIterable<Uint8Array> | null = response.body;
  if (stream) {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maximumBytes) {
        // Leaving the loop cancels the rest of the download.
        return undefined;
      }
      chunks.push(chunk);
    }
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}
