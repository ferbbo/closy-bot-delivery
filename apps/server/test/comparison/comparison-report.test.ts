import { describe, expect, it } from '@jest/globals';

import type { AgentResult } from './compare-agents.js';
import type { TranscriberResult } from './compare-transcribers.js';
import { describeDetails, describeSummary } from './comparison-report.js';

const SAID = 'Soy la señora del 301 y quiero papas';

const agent: AgentResult = {
  candidate: { name: 'Uno', provider: 'groq', model: 'uno', price: { input: 0.5, output: 2 } },
  conversations: [
    {
      name: 'a',
      verdict: 'right',
      expected: { order: null, escalated: false },
      orders: [],
      escalatedFor: null,
      chat: [{ customer: [SAID], bot: 'Hola\n¿Qué más?' }],
    },
    {
      name: 'b',
      verdict: 'wrong',
      expected: {
        order: { items: [{ name: 'Papas', quantity: 2, modifiers: ['Grandes'] }], total: 13_000 },
        escalated: false,
      },
      orders: [{ items: [{ name: 'Papas', quantity: 1, modifiers: [] }], total: 9_000 }],
      escalatedFor: null,
      chat: [{ customer: ['Hola', 'Dos papas'], bot: null }],
    },
  ],
  waitsMs: [1_000, 2_000, 9_400],
  calls: 4,
  inputTokens: 20_000,
  outputTokens: 1_000,
  failures: { rate_limited: 2 },
};

const transcriber: TranscriberResult = {
  candidate: { name: 'Oído', provider: 'groq', model: 'oido', pricePerMinute: 0.006 },
  notes: [
    {
      name: 'a.ogg',
      seconds: 30,
      said: SAID,
      heard: 'quiero papas',
      errors: 6,
      words: 8,
      waitMs: 700,
    },
    { name: 'b.ogg', seconds: 30, said: SAID, heard: null, errors: 0, words: 8, waitMs: 10_000 },
  ],
  failures: { timeout: 1 },
};

describe('the report', () => {
  it('has a table for each kind of candidate', () => {
    const summary = describeSummary({ agents: [agent], transcribers: [transcriber] });

    // (20.000 × 0,5 + 1.000 × 2) / 1.000.000, between two conversations
    expect(summary).toContain(
      '| Uno | 1 de 2 | 0 | 2,0 s · 9,4 s | 2,0 | 10.500 | US$ 0,0060 | rate_limited × 2 |',
    );
    expect(summary).toContain(
      '| Oído | 75,0 % | 1 de 2 | 0,7 s · 0,7 s | US$ 0,0060 | timeout × 1 |',
    );
  });

  it('says that a cost is not known, and has no table for what was not compared', () => {
    const free = { ...agent, candidate: { ...agent.candidate, price: null } };

    const summary = describeSummary({ agents: [free], transcribers: [] });

    expect(summary).toContain('| sin precio |');
    expect(summary).not.toContain('Transcriptor');
  });

  it('keeps what a customer said out of the summary, that is printed', () => {
    const results = { agents: [agent], transcribers: [transcriber] };

    expect(describeSummary(results)).not.toMatch(/301|papas/i);
    expect(describeDetails(results)).toContain(`> **Cliente:** ${SAID}`);
  });

  it('shows what was expected and what there was', () => {
    const details = describeDetails({ agents: [agent], transcribers: [transcriber] });

    expect(details).toContain('| b | mal |');
    expect(details).toContain('Se esperaba: 2 × Papas (Grandes), total $13.000');
    expect(details).toContain('Quedó: 1 × Papas, total $9.000');
    expect(details).toContain('> **Bot:** Hola\n> ¿Qué más?');
    expect(details).toContain('> **Bot:** (nada)');
    expect(details).toContain('Se oyó: (nada)');
  });
});
