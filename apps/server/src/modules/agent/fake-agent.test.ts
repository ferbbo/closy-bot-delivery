import { describe, expect, it } from '@jest/globals';

import { agentTurn } from '../../../test/support/agent-turn.js';
import { describeAgentContract } from '../../../test/support/contracts/agent-contract.js';
import { FakeClock } from '../../platform/clock/fake-clock.js';
import { MESSAGE_TEXT_LIMIT, TURN_LIMIT_MS } from '../../platform/config/limits.js';
import { NO_CHANGES } from './agent.js';
import { FakeAgent } from './fake-agent.js';

describeAgentContract('FakeAgent', () => {
  const agent = new FakeAgent();
  return {
    agent,
    clock: new FakeClock('2026-12-28T00:30:00Z'),
    willReply: (text, tokens = 0) => {
      agent.finishNext({ ending: { kind: 'reply', text }, tokens });
    },
    willSummarize: ({ cart, summary, text }) => {
      const both = `${text}\n\n${summary}`;
      agent.finishNext({
        ending: { kind: 'reply', text: both.length > MESSAGE_TEXT_LIMIT ? summary : both },
        changes: { ...NO_CHANGES, cart },
      });
    },
    willConfirm: (cart) => {
      agent.finishNext({ ending: { kind: 'confirm', cart } });
    },
    willEscalate: (reason, cart) => {
      agent.finishNext({ ending: { kind: 'escalate', reason }, changes: { ...NO_CHANGES, cart } });
    },
    willFail: () => {
      agent.failNext();
    },
  };
});

describe('FakeAgent', () => {
  it('answers the same when nothing is prepared, and keeps the turns it received', async () => {
    const agent = new FakeAgent();
    const turn = agentTurn();

    expect(await agent.respond(turn)).toMatchObject({
      ending: { kind: 'reply', text: 'Respuesta de prueba' },
    });
    expect(agent.turns).toEqual([turn]);
  });

  it('does not keep for the next turn what was prepared for one without time', async () => {
    const agent = new FakeAgent();
    const clock = new FakeClock('2026-12-28T00:30:00Z');
    const late = agentTurn({ clock });
    clock.advance(TURN_LIMIT_MS);
    agent.finishNext({ ending: { kind: 'reply', text: 'Muy tarde' } });

    expect(await agent.respond(late)).toEqual({
      outcome: 'failed',
      tokens: 0,
      outputTokens: 0,
    });
    expect(await agent.respond(agentTurn())).toMatchObject({
      ending: { text: 'Respuesta de prueba' },
    });
  });

  it('runs what the test wants in the middle of a turn, only once', async () => {
    const agent = new FakeAgent();
    let times = 0;
    agent.duringNext(() => {
      times += 1;
      return Promise.reject(new Error('Postgres no responde'));
    });

    await expect(agent.respond(agentTurn())).rejects.toThrow('Postgres no responde');
    await agent.respond(agentTurn());

    expect(times).toBe(1);
  });
});
