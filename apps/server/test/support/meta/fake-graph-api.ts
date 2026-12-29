import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

import { z } from 'zod';

import { FakeMetaAccount } from './fake-meta-account.js';

export interface SentMessage {
  id: string;
  phoneNumberId: string;
  to: string;
  text: string;
}

/**
 * An error of Meta, or one without its code as a proxy gives it; a call that is never answered, or
 * only in part; or an answer that is not JSON.
 */
export type GraphFailure =
  { status: number; code: number | null } | 'timeout' | 'half_answer' | 'invalid_response';

export interface GraphFile {
  content: Buffer;
  mimeType: string;
  /** What Meta says that it measures, if it is not the truth. */
  announcedBytes?: number;
}

const textMessageSchema = z.object({
  messaging_product: z.literal('whatsapp'),
  to: z.string().regex(/^\d{8,15}$/),
  type: z.literal('text'),
  text: z.object({ body: z.string().trim().min(1).max(4_096) }),
});

/**
 * The part of the API of WhatsApp that the bot uses, on a local port, to test the real client over
 * HTTP. For anything else, `FakeWhatsAppClient` is simpler.
 */
export class FakeGraphApi {
  /** The accepted messages, in order. */
  readonly sent: SentMessage[] = [];
  /** Method and address of everything that arrived, in order. */
  readonly calls: string[] = [];
  /** For connecting a restaurant: its app, its messaging account and its numbers. */
  readonly account: FakeMetaAccount;
  private readonly media = new Map<string, GraphFile>();
  private readonly failures: (GraphFailure | null)[] = [];
  private delayMs = 0;
  private readonly accessToken: string;
  private readonly server = createServer((request, response) => {
    this.handle(request, response).catch(() => {
      sendError(response, 500, 1);
    });
  });

  constructor({ accessToken }: { accessToken: string }) {
    this.accessToken = accessToken;
    this.account = new FakeMetaAccount(accessToken);
  }

  /** Returns the address to use as WHATSAPP_API_URL. */
  async start(): Promise<string> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    return this.url;
  }

  async stop(): Promise<void> {
    this.server.close();
    this.server.closeAllConnections();
    await once(this.server, 'close');
  }

  /** The next calls, of any kind, fail like this and in this order. */
  failNext(...failures: GraphFailure[]): void {
    this.failures.push(...failures);
  }

  /** The next call takes this long to be answered. */
  delayNext(milliseconds: number): void {
    this.delayMs = milliseconds;
  }

  /** The next call works, and the one after it fails: a file takes two. */
  failSecond(failure: GraphFailure): void {
    this.failures.push(null, failure);
  }

  putMedia(id: string, file: GraphFile): void {
    this.media.set(id, file);
  }

  private get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port.toString()}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    this.calls.push(`${request.method ?? ''} ${request.url ?? ''}`);
    const written = request.method === 'POST' ? await text(request) : '';
    // Subscribing an app has no body.
    const body: unknown = written === '' ? undefined : JSON.parse(written);
    const failure = this.failures.shift();
    const delayMs = this.delayMs;
    this.delayMs = 0;
    await sleep(delayMs);
    if (failure === 'timeout') {
      return;
    }
    if (failure === 'half_answer') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).write('{"messages":');
      return;
    }
    if (failure === 'invalid_response') {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<html></html>');
      return;
    }
    if (failure?.code === null) {
      response.writeHead(failure.status, { 'Content-Type': 'text/html' }).end('<html></html>');
      return;
    }
    if (failure) {
      sendError(response, failure.status, failure.code);
      return;
    }
    const ofAccount = this.account.answer(
      request.method ?? '',
      new URL(request.url ?? '', this.url),
      request.headers.authorization?.replace(/^Bearer /, ''),
      body,
    );
    if (ofAccount) {
      if ('body' in ofAccount) {
        sendJson(response, ofAccount.status, ofAccount.body);
      } else {
        sendError(response, ofAccount.status, ofAccount.code);
      }
      return;
    }
    if (request.headers.authorization !== `Bearer ${this.accessToken}`) {
      sendError(response, 401, 190);
      return;
    }

    const [version, id = '', action] = (request.url ?? '').split('/').slice(1);
    if (request.method === 'POST' && action === 'messages') {
      this.receiveMessage(id, body, response);
    } else if (request.method === 'GET' && action === undefined) {
      this.serveMedia(id, { asFile: version === 'files' }, response);
    } else {
      sendError(response, 404, 100);
    }
  }

  private receiveMessage(phoneNumberId: string, body: unknown, response: ServerResponse): void {
    const message = textMessageSchema.safeParse(body);
    if (!message.success) {
      sendError(response, 400, 100);
      return;
    }
    const { to, text: written } = message.data;
    const id = `wamid.FAKE_${(this.sent.length + 1).toString()}`;
    this.sent.push({ id, phoneNumberId, to, text: written.body });
    sendJson(response, 200, {
      messaging_product: 'whatsapp',
      contacts: [{ input: to, wa_id: to }],
      messages: [{ id }],
    });
  }

  private serveMedia(id: string, { asFile }: { asFile: boolean }, response: ServerResponse): void {
    const file = this.media.get(id);
    if (!file) {
      sendError(response, 404, 100);
    } else if (asFile) {
      response.writeHead(200, { 'Content-Type': file.mimeType }).end(file.content);
    } else {
      sendJson(response, 200, {
        messaging_product: 'whatsapp',
        id,
        url: `${this.url}/files/${id}`,
        mime_type: file.mimeType,
        file_size: file.announcedBytes ?? file.content.length,
      });
    }
  }
}

function sendError(response: ServerResponse, status: number, code: number): void {
  sendJson(response, status, {
    error: { message: 'Error de la Meta falsa', type: 'OAuthException', code },
  });
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}
