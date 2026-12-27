import { randomUUID } from 'node:crypto';

import type { AgentTurn } from '../../src/modules/agent/agent.js';
import type { Clock } from '../../src/platform/clock/clock.js';
import { Deadline } from '../../src/platform/clock/deadline.js';
import { FakeClock } from '../../src/platform/clock/fake-clock.js';
import { TURN_LIMIT_MS } from '../../src/platform/config/limits.js';

/** A first message, with the whole time of a turn and the restaurant open. */
export function agentTurn({
  clock = new FakeClock('2026-12-28T00:30:00Z'),
  ...turn
}: Partial<AgentTurn> & { clock?: Clock } = {}): AgentTurn {
  return {
    turnId: randomUUID(),
    restaurant: { id: randomUUID(), name: 'Restaurante de prueba' },
    conversationId: randomUUID(),
    customerId: randomUUID(),
    history: [],
    messages: ['Hola'],
    acceptsOrders: true,
    deadline: new Deadline(clock, TURN_LIMIT_MS),
    ...turn,
  };
}
