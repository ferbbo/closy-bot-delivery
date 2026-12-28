import type { IncomingMessage } from 'node:http';

/**
 * The address of whoever asks. The proxy of Railway writes it in `X-Real-IP`, over what the client
 * may have sent; without a proxy the header is a lie of the client, so only the connection counts.
 */
export function requestOrigin(
  request: IncomingMessage,
  { isBehindProxy }: { isBehindProxy: boolean },
): string {
  const written = isBehindProxy ? request.headers['x-real-ip'] : undefined;
  return written?.toString() ?? request.socket.remoteAddress ?? '';
}
