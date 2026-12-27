// A bridged session's state (P5 O9 M2, Interfaces §A `LaneAState`): what its state stream says it is doing. What `/status`
// says it can do, its turn, requests, mode and move are the driver's cases (driver.test.ts).
import { describe, expect, it } from 'vitest';
import { SessionFold } from './state';

describe('the session fold', () => {
  const snapshot = {
    type: 'snapshot', sessionInfo: { model: 'claude-opus-4-5' }, turns: [{ turnId: 't1', agentId: null }], override: null, pending: [], settled: [],
  };

  // The O9 sitting (item 4): `/model haiku` and `/effort low` typed in the terminal reach no event of their own; the
  // session's next main-loop request says them (`step start`, as the sitting's bridge stream recorded it).
  it('follows the model and effort the main loop’s latest request ran on, over the one the session started with', () => {
    const fold = new SessionFold('s');
    fold.snapshot(snapshot);
    expect(fold.view()).toMatchObject({ model: 'claude-opus-4-5', effort: null });
    expect(fold.event({ type: 'step', phase: 'start', turnId: 't1', agentId: null, step: 0, model: 'claude-opus-4-5', effort: 'xhigh', messageCount: 3 })).toBe(true);
    expect(fold.view()).toMatchObject({ model: 'claude-opus-4-5', effort: 'xhigh' });
    expect(fold.event({ type: 'step', phase: 'start', turnId: 't1', agentId: null, step: 1, model: 'claude-opus-4-5', effort: 'xhigh', messageCount: 5 })).toBe(false); // nothing new
    expect(fold.event({ type: 'step', phase: 'start', turnId: 't2', agentId: 'a1', step: 0, model: 'claude-haiku-4-5', effort: null, messageCount: 1 })).toBe(false); // a subagent's own
    expect(fold.event({ type: 'step', phase: 'start', turnId: 't3', agentId: null, step: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 9 })).toBe(true);
    expect(fold.view()).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low' });
    // a fresh stream's snapshot names the model the bridge read when it loaded: what a request ran on since is newer
    fold.snapshot(snapshot);
    expect(fold.view()).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low' });
    // a new session (`/clear`) starts on its own model, its effort unknown until its first request
    fold.event({ type: 'session', phase: 'start', model: 'claude-sonnet-5-5' });
    expect(fold.view()).toMatchObject({ model: 'claude-sonnet-5-5', effort: null });
  });

  // RW6: a Stop is bound to the turn's id, so one left standing here would refuse every Stop of the turn that runs
  it('takes the main turn a heartbeat names in place of one whose end it never heard', () => {
    const fold = new SessionFold('s');
    fold.snapshot(snapshot);
    expect(fold.event({ type: 'heartbeat', state: { mainTurn: 't2' } })).toBe(true);
    expect(fold.view().turn).toEqual({ running: true, unknown: false, id: 't2' });
  });
});
