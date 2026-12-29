import { beforeEach, describe, expect, it } from '@jest/globals';

import { SignalJudge } from './signal-judge.js';

const START = Date.parse('2026-12-29T00:00:00Z');
const minutes = (count: number) => new Date(START + count * 60_000);

describe('SignalJudge', () => {
  let judge: SignalJudge;

  beforeEach(() => {
    judge = new SignalJudge();
  });

  /** What it would say at that moment, delivered. */
  const said = (minute: number, readings: Parameters<SignalJudge['judge']>[0]) => {
    const notices = judge.judge(readings, minutes(minute));
    for (const notice of notices) {
      judge.delivered(notice, minutes(minute));
    }
    return notices.map(({ signal, kind }) => `${signal} ${kind}`);
  };

  it.each([
    ['slow_turns', 15, 15.1],
    ['model_errors', 0.1, 0.11],
    ['failed_messages', 0, 1],
    ['tokens_per_order', 0.3, 0.31],
    ['messages_per_order', 0.3, 0.31],
    ['database_connections', 0.8, 0.81],
  ] as const)('%s: %d is still fine, %d is not', (signal, limit, over) => {
    expect(said(0, { [signal]: limit })).toEqual([]);
    expect(said(1, { [signal]: over })).toEqual([`${signal} started`]);
  });

  it('waits two minutes before saying that turns are late', () => {
    expect(said(0, { oldest_pending_turn: 31 })).toEqual([]);
    expect(said(1.5, { oldest_pending_turn: 90 })).toEqual([]);
    expect(said(2, { oldest_pending_turn: 31 })).toEqual(['oldest_pending_turn started']);
  });

  it('starts to count again if they were on time in between', () => {
    said(0, { oldest_pending_turn: 31 });
    said(1, { oldest_pending_turn: 30 });

    expect(said(2, { oldest_pending_turn: 31 })).toEqual([]);
    expect(said(4, { oldest_pending_turn: 31 })).toEqual(['oldest_pending_turn started']);
  });

  it('says it once, again each hour while it lasts, and when it ends', () => {
    expect(said(0, { failed_messages: 1 })).toEqual(['failed_messages started']);
    expect(said(1, { failed_messages: 2 })).toEqual([]);
    expect(said(59, { failed_messages: 2 })).toEqual([]);
    expect(said(60, { failed_messages: 2 })).toEqual(['failed_messages continues']);
    expect(said(61, { failed_messages: 0 })).toEqual(['failed_messages ended']);
    expect(said(62, { failed_messages: 0 })).toEqual([]);
    expect(said(63, { failed_messages: 1 })).toEqual(['failed_messages started']);
  });

  it('too little data is not a problem, but not knowing is not the end of one', () => {
    expect(said(0, { slow_turns: null })).toEqual([]);
    expect(said(1, { slow_turns: 20 })).toEqual(['slow_turns started']);
    expect(said(2, {})).toEqual([]);
    expect(said(3, { slow_turns: null })).toEqual(['slow_turns ended']);
  });

  it('insists on what could not be delivered', () => {
    const notice = { signal: 'failed_messages', kind: 'started', value: 1 } as const;

    expect(judge.judge({ failed_messages: 1 }, minutes(0))).toEqual([notice]);
    expect(judge.judge({ failed_messages: 1 }, minutes(1))).toEqual([notice]);
    judge.delivered(notice, minutes(1));
    expect(judge.judge({ failed_messages: 1 }, minutes(2))).toEqual([]);
    expect(judge.judge({ failed_messages: 0 }, minutes(3))).toMatchObject([{ kind: 'ended' }]);
    expect(judge.judge({ failed_messages: 0 }, minutes(4))).toMatchObject([{ kind: 'ended' }]);
  });
});
