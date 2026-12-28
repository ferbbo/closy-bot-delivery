import { describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { recordingLogger } from '../../../test/support/recording-logger.js';
import { FakeDecider, FakeInjectionGuard, FakeLanguageModel } from '../../platform/ai/fake-ai.js';
import { Decider } from '../../platform/ai/decider.js';
import { InjectionGuard } from '../../platform/ai/injection-guard.js';
import { LanguageModel } from '../../platform/ai/language-model.js';
import { Transcriber } from '../../platform/ai/transcriber.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import type { AppConfig } from '../../platform/config/app-config.js';
import { DatabaseModule } from '../../platform/database/database.module.js';
import { PlatformModule } from '../../platform/platform.module.js';
import { Bucket } from '../../platform/storage/bucket.js';
import { StorageModule } from '../../platform/storage/storage.module.js';
import { WhatsAppClient } from '../../platform/whatsapp/whatsapp-client.js';
import { Agent } from '../agent/agent.js';
import { AgentTools } from '../agent/agent-tools.js';
import { ModelAgent } from '../agent/loop/model-agent.js';
import { CartTurnEffects } from '../agent/tools/cart-turn-effects.js';
import { RestaurantTools } from '../agent/tools/restaurant-tools.js';
import { TurnEffects } from '../agent/turn-effects.js';
import { InboundMedia } from './media/inbound-media.js';
import { OrchestratorModule } from './orchestrator.module.js';

/** The part of the worker that runs the turns, as the process starts it but without a database. */
async function startWith(NODE_ENV: AppConfig['NODE_ENV']) {
  const { logger, records } = recordingLogger();
  const module = await Test.createTestingModule({
    imports: [
      PlatformModule.with({
        config: { NODE_ENV, PORT: 3001, LOG_LEVEL: 'info' },
        clock: new FakeClock('2026-12-28T00:30:00Z'),
        logger,
      }),
      DatabaseModule.forUrl(undefined),
      StorageModule,
      OrchestratorModule,
    ],
  }).compile();
  return { module, warnings: records.filter(({ level }) => level === 'warn') };
}

describe('OrchestratorModule', () => {
  it('finds everything that a turn needs, and says what is simulated', async () => {
    const { module, warnings } = await startWith('development');
    const get = (token: Parameters<typeof module.get>[0]): unknown =>
      module.get(token, { strict: false });

    expect(get(InboundMedia)).toBeInstanceOf(InboundMedia);
    expect(get(LanguageModel)).toBeInstanceOf(FakeLanguageModel);
    expect(get(Decider)).toBeInstanceOf(FakeDecider);
    expect(get(InjectionGuard)).toBeInstanceOf(FakeInjectionGuard);
    expect(get(Transcriber)).toBeInstanceOf(Transcriber);
    expect(get(WhatsAppClient)).toBeInstanceOf(WhatsAppClient);
    expect(get(Bucket)).toBeInstanceOf(Bucket);
    expect(warnings.map(({ context }) => context).sort()).toEqual([
      'Bucket',
      'Models',
      'Transcriber',
      'WhatsApp',
    ]);
  });

  it.each(['development', 'production'] as const)(
    'D-130 runs the turns with the real agent in %s',
    async (environment) => {
      const { module } = await startWith(environment);

      expect(module.get(Agent, { strict: false })).toBeInstanceOf(ModelAgent);
      expect(module.get(AgentTools, { strict: false })).toBeInstanceOf(RestaurantTools);
      expect(module.get(TurnEffects, { strict: false })).toBeInstanceOf(CartTurnEffects);
    },
  );
});
