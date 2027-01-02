import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { PostgresCatalog } from '../../../src/modules/catalog/postgres-catalog.js';
import { PostgresInboundMedia } from '../../../src/modules/orchestrator/media/postgres-inbound-media.js';
import { TurnReader } from '../../../src/modules/orchestrator/turn-reader.js';
import { TurnRunner } from '../../../src/modules/orchestrator/turn-runner.js';
import {
  VOICE_NOTE_MISSING,
  VOICE_NOTE_NOT_UNDERSTOOD,
  VOICE_NOTE_TOO_LONG,
} from '../../../src/modules/orchestrator/turn-texts.js';
import { Transcriber, type TranscriptionRequest } from '../../../src/platform/ai/transcriber.js';
import { Deadline } from '../../../src/platform/clock/deadline.js';
import { FakeClock } from '../../../src/platform/clock/fake-clock.js';
import {
  MEDIA_SIZE_LIMIT_BYTES,
  PARALLEL_TRANSCRIPTIONS,
  TURN_LIMIT_MS,
} from '../../../src/platform/config/limits.js';
import { FakeCalls } from '../../../src/platform/external/fake-calls.js';
import { FakeBucket } from '../../../src/platform/storage/fake-bucket.js';
import { AccessTokenVault } from '../../../src/platform/whatsapp/access-token-vault.js';
import { fakeVoiceNote } from '../../../src/platform/whatsapp/fake-voice-note.js';
import { MetaWhatsAppClient } from '../../../src/platform/whatsapp/meta-whatsapp-client.js';
import { describeInboundMediaContract } from '../../support/contracts/inbound-media-contract.js';
import { FakeGraphApi, type GraphFile } from '../../support/meta/fake-graph-api.js';
import { recordingLogger } from '../../support/recording-logger.js';
import {
  Chat,
  claimOne,
  createOpenRestaurant,
  createOrchestrator,
  NOW,
} from '../orchestrator/turn-fixtures.js';
import { createTestDatabase, type TestDatabase } from '../support/test-database.js';

const TOKEN = 'fake-access-token';
const MISSING = { status: 404, code: 100 };
const OUTAGE = { status: 500, code: 1 };
const JPEG = { content: Buffer.from([255, 216, 255]), mimeType: 'image/jpeg' };

/** It hears what the test wrote inside each note. */
class ListeningTranscriber extends Transcriber {
  readonly calls = new FakeCalls<TranscriptionRequest, { text: string }>(({ content }) => ({
    text: /«(.*)»/.exec(Buffer.from(content).toString())?.[1] ?? '',
  }));
  /** What each one waits for before it answers. The test says until when. */
  untilHeard: Promise<unknown> = Promise.resolve();
  started = 0;

  async transcribe(request: TranscriptionRequest) {
    this.started += 1;
    await this.untilHeard;
    return this.calls.receive(request);
  }
}

/** The real one, with Meta on a local port, and the bucket and the transcriber in memory. */
async function createMedia(db: TestDatabase) {
  const graph = new FakeGraphApi({ accessToken: TOKEN });
  const clock = new FakeClock(NOW);
  const vault = new AccessTokenVault('encryption-key');
  const transcriber = new ListeningTranscriber();
  const bucket = new FakeBucket();
  const { logger, records } = recordingLogger();
  const whatsapp = new MetaWhatsAppClient({ apiUrl: await graph.start(), apiVersion: 'v24.0' });
  const media = new PostgresInboundMedia(
    db.database,
    whatsapp,
    vault,
    transcriber,
    bucket,
    clock,
    logger,
  );

  const connectRestaurant = async (id: string, token = TOKEN) => {
    await db.owner.query('UPDATE restaurants SET whatsapp_token_encrypted = $2 WHERE id = $1', [
      id,
      vault.seal(id, token),
    ]);
  };
  const createRestaurant = async () => {
    const { restaurantId } = await createOpenRestaurant(db);
    await connectRestaurant(restaurantId);
    return restaurantId;
  };
  const receive = async (chat: Chat, kind: 'audio' | 'image', file: GraphFile) => {
    const mediaId = randomUUID();
    graph.putMedia(mediaId, file);
    await chat.write({ kind, whatsappMediaId: mediaId });
    return chat.lastMessageId();
  };
  const voiceNote = ({ seconds = 5, says = 'Hola' } = {}): GraphFile => ({
    content: Buffer.from(fakeVoiceNote({ seconds, comment: `«${says}»` })),
    mimeType: 'audio/ogg; codecs=opus',
  });
  return {
    ...{ graph, clock, transcriber, bucket, records, media },
    ...{ connectRestaurant, createRestaurant, receive, voiceNote },
  };
}

type Media = Awaited<ReturnType<typeof createMedia>>;

async function stored(db: TestDatabase, messageId: string) {
  const { rows } = await db.owner.query<{ text: string | null; mediaKey: string | null }>(
    'SELECT text, media_key AS "mediaKey" FROM messages WHERE id = $1',
    [messageId],
  );
  return rows[0];
}

describeInboundMediaContract('PostgresInboundMedia', async () => {
  const db = await createTestDatabase();
  const real = await createMedia(db);
  const { graph, clock, transcriber, media, createRestaurant, receive, voiceNote } = real;
  const chatOf = (restaurantId: string) => new Chat(db, clock, restaurantId);
  return {
    media,
    clock,
    createRestaurant,
    createVoiceNote: (restaurantId, note) =>
      receive(chatOf(restaurantId), 'audio', voiceNote(note)),
    createImage: (restaurantId) => receive(chatOf(restaurantId), 'image', JPEG),
    willBeMissing: () => {
      graph.failNext(MISSING);
    },
    willFail: () => {
      graph.failNext(OUTAGE);
    },
    transcriptions: () => transcriber.calls.requests.length,
    storedTextOf: async (_restaurantId, messageId) => (await stored(db, messageId))?.text ?? null,
    close: async () => {
      await graph.stop();
      await db.drop();
    },
  };
});

describe('PostgresInboundMedia', () => {
  let db: TestDatabase;
  let real: Media;
  let restaurantId: string;
  let chat: Chat;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  beforeEach(async () => {
    await db.owner.query('TRUNCATE restaurants CASCADE');
    real = await createMedia(db);
    restaurantId = await real.createRestaurant();
    chat = new Chat(db, real.clock, restaurantId);
  });

  afterEach(async () => {
    await real.graph.stop();
  });

  afterAll(async () => {
    await db.drop();
  });

  const request = (messageId: string, ownerId = restaurantId) => ({
    restaurantId: ownerId,
    messageId,
    deadline: new Deadline(real.clock, TURN_LIMIT_MS),
  });
  const transcribe = (messageId: string) => real.media.transcribe(request(messageId));
  const keepImage = (messageId: string) => real.media.keepImage(request(messageId));

  describe('a voice note', () => {
    it('is kept in the bucket and written with its transcription', async () => {
      const file = real.voiceNote({ says: 'Dos hamburguesas' });
      const note = await real.receive(chat, 'audio', file);

      expect(await transcribe(note)).toEqual({ outcome: 'transcribed', text: 'Dos hamburguesas' });

      const mediaKey = `restaurantes/${restaurantId}/${note}.ogg`;
      expect(await stored(db, note)).toEqual({ text: 'Dos hamburguesas', mediaKey });
      expect(real.bucket.files.get(mediaKey)).toEqual({
        content: new Uint8Array(file.content),
        contentType: 'audio/ogg',
      });
      expect(await chat.usage()).toEqual([
        { input: 0, output: 0, seconds: 5, at: real.clock.now() },
      ]);
    });

    it('is transcribed although the bucket fails, and it says so', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote());
      real.bucket.puts.failNext({ reason: 'unavailable' });

      expect(await transcribe(note)).toEqual({ outcome: 'transcribed', text: 'Hola' });
      expect(await stored(db, note)).toEqual({ text: 'Hola', mediaKey: null });
      expect(real.records).toMatchObject([
        { level: 'warn', message_id: note, reason: 'unavailable' },
      ]);
    });

    it('writes nothing when nobody transcribes it, and is worth repeating', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote());
      real.transcriber.calls.failNext({ reason: 'rate_limited' });

      expect(await transcribe(note)).toEqual({ outcome: 'failed' });
      expect(await stored(db, note)).toEqual({ text: null, mediaKey: null });
      expect(real.records).toMatchObject([
        { level: 'warn', message_id: note, reason: 'rate_limited' },
      ]);
      expect(await chat.usage()).toEqual([]);
      expect(await transcribe(note)).toMatchObject({ outcome: 'transcribed' });
    });

    it('F-22 is not kept nor transcribed when it is too long', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote({ seconds: 61 }));

      expect(await transcribe(note)).toEqual({ outcome: 'too_long' });
      expect(await stored(db, note)).toEqual({ text: null, mediaKey: null });
      expect(real.bucket.files.size).toBe(0);
    });

    it('is too long when it weighs too much', async () => {
      const file = { ...real.voiceNote(), announcedBytes: MEDIA_SIZE_LIMIT_BYTES + 1 };

      expect(await transcribe(await real.receive(chat, 'audio', file))).toEqual({
        outcome: 'too_long',
      });
    });

    it('D-117 is not paid for when its length cannot be read, but a person can hear it', async () => {
      const song = { content: Buffer.from('ID3 una canción'), mimeType: 'audio/mpeg' };
      const note = await real.receive(chat, 'audio', song);

      expect(await transcribe(note)).toEqual({ outcome: 'not_understood' });
      expect(await stored(db, note)).toEqual({
        text: '',
        mediaKey: `restaurantes/${restaurantId}/${note}.mp3`,
      });
      expect(real.transcriber.calls.requests).toEqual([]);
      expect(await chat.usage()).toEqual([]);
    });

    it('has no words when the transcriber only gives punctuation', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote({ says: ' ... ' }));

      expect(await transcribe(note)).toEqual({ outcome: 'not_understood' });
      expect(await stored(db, note)).toMatchObject({ text: '' });
      // It was heard, so it was paid for.
      expect(await chat.usage()).toMatchObject([{ seconds: 5 }]);
    });

    it('says the same to two turns that ask at once', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote());
      real.transcriber.calls.answerNext({ text: 'Una cosa' }, { text: 'Otra cosa' });

      const [first, second] = await Promise.all([transcribe(note), transcribe(note)]);

      expect(first).toEqual(second);
      expect(first).toEqual({
        outcome: 'transcribed',
        text: (await stored(db, note))?.text,
      });
      // The second one may arrive once it is written. Each one that was paid for counts.
      expect(await chat.usage()).toHaveLength(real.transcriber.calls.requests.length);
    });

    it('is never transcribed with more than the limit at once', async () => {
      const notes: string[] = [];
      for (let index = 0; index < PARALLEL_TRANSCRIPTIONS + 3; index += 1) {
        notes.push(await real.receive(chat, 'audio', real.voiceNote()));
      }
      const answers: (() => void)[] = [];
      real.transcriber.untilHeard = new Promise<void>((resolve) => answers.push(resolve));

      const heard = Promise.all(notes.map(transcribe));
      // Once all of them are in the bucket, only the limit keeps the last ones waiting.
      while (real.bucket.files.size < notes.length) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      expect(real.transcriber.started).toBe(PARALLEL_TRANSCRIPTIONS);
      answers[0]?.();

      expect(await heard).toEqual(notes.map(() => ({ outcome: 'transcribed', text: 'Hola' })));
    });

    it('is not paid for when there is no time left to hear the answer', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote());
      const late = request(note);
      real.clock.advance(TURN_LIMIT_MS - 2_999);

      expect(await real.media.transcribe(late)).toEqual({ outcome: 'failed' });
      expect(real.transcriber.calls.requests).toEqual([]);
    });

    it('is transcribed in what is left of the turn', async () => {
      const note = await real.receive(chat, 'audio', real.voiceNote());
      const late = request(note);
      real.clock.advance(TURN_LIMIT_MS - 4_000);

      await real.media.transcribe(late);

      expect(real.transcriber.calls.requests).toMatchObject([{ timeoutMs: 4_000 }]);
    });
  });

  describe('an image', () => {
    it.each([
      ['image/jpeg', 'jpg'],
      ['image/png', 'png'],
      ['image/webp', 'webp'],
    ])('of type %s is kept with its type, and writes nothing', async (mimeType, extension) => {
      const image = await real.receive(chat, 'image', { ...JPEG, mimeType });
      const mediaKey = `restaurantes/${restaurantId}/${image}.${extension}`;

      expect(await keepImage(image)).toEqual({ outcome: 'kept', mediaKey });
      expect(real.bucket.files.get(mediaKey)).toEqual({
        content: new Uint8Array(JPEG.content),
        contentType: mimeType,
      });
      expect(await stored(db, image)).toEqual({ text: null, mediaKey: null });
    });

    it.each(['text/html', 'image/svg+xml', 'audio/ogg'])(
      'is not kept when it is something else: %s',
      async (mimeType) => {
        const image = await real.receive(chat, 'image', { ...JPEG, mimeType });

        expect(await keepImage(image)).toEqual({ outcome: 'missing' });
        expect(real.bucket.files.size).toBe(0);
      },
    );

    it('is asked for again when it weighs too much', async () => {
      const file = { ...JPEG, announcedBytes: MEDIA_SIZE_LIMIT_BYTES + 1 };

      expect(await keepImage(await real.receive(chat, 'image', file))).toEqual({
        outcome: 'missing',
      });
    });

    it('is worth repeating when the bucket fails', async () => {
      const image = await real.receive(chat, 'image', JPEG);
      real.bucket.puts.failNext({ reason: 'rejected', code: 'http_403' });

      expect(await keepImage(image)).toEqual({ outcome: 'failed' });
      expect(real.records).toMatchObject([{ message_id: image, reason: 'http_403' }]);
    });
  });

  it('does not bring the file of another restaurant', async () => {
    const other = await real.createRestaurant();
    const note = await real.receive(chat, 'audio', real.voiceNote());
    const image = await real.receive(chat, 'image', JPEG);

    await expect(real.media.transcribe(request(note, other))).rejects.toThrow(
      'no tiene un archivo',
    );
    await expect(real.media.keepImage(request(image, other))).rejects.toThrow(
      'no tiene un archivo',
    );
    expect(real.graph.calls).toEqual([]);
  });

  it('does not take an image for a voice note, nor the other way around', async () => {
    const note = await real.receive(chat, 'audio', real.voiceNote());
    const image = await real.receive(chat, 'image', JPEG);

    await expect(transcribe(image)).rejects.toThrow('no tiene un archivo');
    await expect(keepImage(note)).rejects.toThrow('no tiene un archivo');
  });

  it('fails without calling Meta when the restaurant has no token', async () => {
    const note = await real.receive(chat, 'audio', real.voiceNote());
    await db.owner.query('UPDATE restaurants SET whatsapp_token_encrypted = NULL');

    expect(await transcribe(note)).toEqual({ outcome: 'failed' });
    expect(real.graph.calls).toEqual([]);
    expect(real.records).toMatchObject([{ level: 'error', reason: 'missing_access_token' }]);
  });

  it.each([
    [401, 190],
    [403, 200],
    [401, null],
  ])(
    'D-119 does not ask the customer again when Meta refuses our token: %i %p',
    async (status, code) => {
      const note = await real.receive(chat, 'audio', real.voiceNote());
      const image = await real.receive(chat, 'image', JPEG);
      real.graph.failNext({ status, code }, { status, code });

      expect(await transcribe(note)).toEqual({ outcome: 'failed' });
      expect(await keepImage(image)).toEqual({ outcome: 'failed' });
      expect(await stored(db, note)).toEqual({ text: null, mediaKey: null });
    },
  );

  it('never writes in the logs what the customer said', async () => {
    const note = await real.receive(chat, 'audio', real.voiceNote({ says: 'Vivo en la calle 1' }));
    real.bucket.puts.failNext({ reason: 'timeout' });
    await transcribe(note);

    expect(JSON.stringify(real.records)).not.toMatch(/calle|fake-access-token/);
  });

  describe('in a turn', () => {
    const createWorker = () => {
      const worker = createOrchestrator(db, real.clock);
      const { queue, escalation, orders, closer, injections, agent, logger } = worker;
      const catalog = new PostgresCatalog(real.clock);
      const reader = new TurnReader(db.database, escalation, catalog, orders, real.clock);
      const runner = new TurnRunner(
        ...([queue, reader, closer, real.media, injections, agent, real.clock, logger] as const),
      );
      return { worker, agent, runTurn: async () => runner.run(await claimOne(worker)) };
    };

    it('F-22 T-11 answers it as a text, and repeating the turn does not pay twice', async () => {
      const { agent, runTurn } = createWorker();
      await real.receive(chat, 'audio', real.voiceNote({ says: 'Quiero unas papas' }));
      await chat.readDataNotice();
      real.clock.advance(3_000);
      agent.duringNext(() => Promise.reject(new Error('El worker falló')));

      await runTurn();
      expect(await chat.answers()).toEqual([]);
      real.clock.advance(10_000);
      await runTurn();

      expect(agent.turns.map(({ messages }) => messages)).toEqual([
        ['Quiero unas papas'],
        ['Quiero unas papas'],
      ]);
      expect(await chat.answers()).toHaveLength(1);
      expect(real.transcriber.calls.requests).toHaveLength(1);
      expect(real.graph.calls).toHaveLength(2);
    });

    it.each<[string, (media: Media) => GraphFile, string]>([
      ['too long', ({ voiceNote }) => voiceNote({ seconds: 75 }), VOICE_NOTE_TOO_LONG],
      ['without words', ({ voiceNote }) => voiceNote({ says: '' }), VOICE_NOTE_NOT_UNDERSTOOD],
    ])('F-22 asks for another one when it is %s', async (_name, file, answer) => {
      const { agent, runTurn } = createWorker();
      await real.receive(chat, 'audio', file(real));
      await chat.readDataNotice();
      real.clock.advance(3_000);

      await runTurn();

      expect(await chat.answers()).toEqual([answer]);
      expect(agent.turns).toEqual([]);
    });

    it('asks to send it again when Meta no longer has it', async () => {
      const { runTurn } = createWorker();
      await chat.write({ kind: 'audio', whatsappMediaId: 'gone' });
      await chat.readDataNotice();
      real.clock.advance(3_000);

      await runTurn();

      expect(await chat.answers()).toEqual([VOICE_NOTE_MISSING]);
    });
  });
});
