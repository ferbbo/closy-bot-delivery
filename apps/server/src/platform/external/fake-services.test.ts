import { describe, expect, it } from '@jest/globals';

import {
  FakeDecider,
  FakeInjectionGuard,
  FakeLanguageModel,
  FakeTranscriber,
} from '../ai/fake-ai.js';
import type { ModelRequest } from '../ai/language-model.js';
import { FakeBucket } from '../storage/fake-bucket.js';
import { FakeWhatsAppClient } from '../whatsapp/fake-whatsapp-client.js';
import type { ExternalFailure, ExternalResult } from './external-result.js';

const RESTAURANT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const AUDIO = new Uint8Array([1, 2, 3]);

const modelRequest: ModelRequest = {
  instructions: 'Atiende el pedido',
  messages: [{ role: 'user', text: 'hola' }],
  tools: [],
  maxOutputTokens: 300,
  timeoutMs: 20_000,
};

interface FakeService {
  calls: { requests: readonly unknown[]; failNext: (failure: ExternalFailure) => void };
  call: (timeoutMs: number) => Promise<ExternalResult<unknown>>;
}

const services: Record<string, () => FakeService> = {
  LanguageModel: () => {
    const model = new FakeLanguageModel();
    return {
      calls: model.replies,
      call: (timeoutMs) => model.reply({ ...modelRequest, timeoutMs }),
    };
  },
  Transcriber: () => {
    const transcriber = new FakeTranscriber();
    return {
      calls: transcriber.transcriptions,
      call: (timeoutMs) =>
        transcriber.transcribe({ content: AUDIO, mimeType: 'audio/ogg', timeoutMs }),
    };
  },
  Decider: () => {
    const decider = new FakeDecider();
    return {
      calls: decider.decisions,
      call: (timeoutMs) =>
        decider.decide({ question: '¿Confirma?', subject: { text: 'sí' }, timeoutMs }),
    };
  },
  InjectionGuard: () => {
    const guard = new FakeInjectionGuard();
    return {
      calls: guard.assessments,
      call: (timeoutMs) => guard.assess({ text: 'hola', timeoutMs }),
    };
  },
  'WhatsAppClient.sendText': () => {
    const whatsapp = new FakeWhatsAppClient();
    return {
      calls: whatsapp.sends,
      call: (timeoutMs) =>
        whatsapp.sendText({
          phoneNumberId: '1',
          accessToken: 'token',
          to: '570000000001',
          text: 'Hola',
          timeoutMs,
        }),
    };
  },
  'WhatsAppClient.downloadMedia': () => {
    const whatsapp = new FakeWhatsAppClient();
    return {
      calls: whatsapp.downloads,
      call: (timeoutMs) =>
        whatsapp.downloadMedia({ mediaId: 'media-1', accessToken: 'token', timeoutMs }),
    };
  },
  Bucket: () => {
    const bucket = new FakeBucket();
    return {
      calls: bucket.puts,
      call: (timeoutMs) =>
        bucket.save({
          restaurantId: RESTAURANT,
          name: 'nota.ogg',
          content: AUDIO,
          contentType: 'audio/ogg',
          timeoutMs,
        }),
    };
  },
};

const FAILURES: ExternalFailure[] = [
  { reason: 'timeout' },
  { reason: 'rate_limited' },
  { reason: 'unavailable' },
  { reason: 'invalid_response' },
  { reason: 'rejected', code: '131047' },
];

describe.each(Object.entries(services))('fake %s', (_name, create) => {
  it('answers without being told how', async () => {
    expect(await create().call(1_000)).toMatchObject({ ok: true });
  });

  it.each(FAILURES)('knows how to fail: $reason', async (failure) => {
    const { calls, call } = create();
    calls.failNext(failure);

    expect(await call(1_000)).toEqual({ ok: false, failure });
    expect(await call(1_000)).toMatchObject({ ok: true });
    expect(calls.requests).toHaveLength(2);
  });

  it('does not make the call when there is no time left', async () => {
    const { calls, call } = create();

    expect(await call(0)).toEqual({ ok: false, failure: { reason: 'timeout' } });
    expect(calls.requests).toHaveLength(0);
  });
});

describe('what a test can prepare and check', () => {
  it('plays the prepared answers and failures in order', async () => {
    const model = new FakeLanguageModel();
    const menu = {
      text: null,
      toolCalls: [{ id: 'call-1', name: 'ver_menu', arguments: {} }],
      usage: { inputTokens: 10, outputTokens: 5 },
    };
    model.replies.answerNext(menu);
    model.replies.failNext({ reason: 'rate_limited' });

    expect(await model.reply(modelRequest)).toEqual({ ok: true, value: menu });
    expect(await model.reply(modelRequest)).toMatchObject({ failure: { reason: 'rate_limited' } });
    expect(await model.reply(modelRequest)).toMatchObject({ ok: true });
  });

  it('keeps each request as it was when it arrived', async () => {
    const model = new FakeLanguageModel();
    const request = { ...modelRequest, messages: [...modelRequest.messages] };

    await model.reply(request);
    request.messages.push({ role: 'user', text: 'otro' });

    expect(model.replies.requests).toEqual([modelRequest]);
  });

  it('does not confirm an order nor see an attack unless it is told to', async () => {
    const decision = await new FakeDecider().decide({
      question: '¿Confirma?',
      subject: { text: 'sí' },
      timeoutMs: 1_000,
    });
    const assessment = await new FakeInjectionGuard().assess({ text: 'hola', timeoutMs: 1_000 });

    expect(decision).toEqual({ ok: true, value: { probability: 0 } });
    expect(assessment).toEqual({ ok: true, value: { probability: 0 } });
  });

  it('gives each sent message its own id', async () => {
    const whatsapp = new FakeWhatsAppClient();
    const message = {
      phoneNumberId: '1',
      accessToken: 'token',
      to: '570000000001',
      text: 'Hola',
      timeoutMs: 1_000,
    };

    expect(await whatsapp.sendText(message)).not.toEqual(await whatsapp.sendText(message));
  });
});
