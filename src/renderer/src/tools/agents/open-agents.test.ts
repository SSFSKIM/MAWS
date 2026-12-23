// How the person left each session's tree of agents (./open-agents.ts): its branches and folds, kept across restarts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, TaskId } from '@shared/graph/ids';
import { AGENTS_TREE_BRANCHES_MAX, AGENTS_TREE_SESSIONS_MAX, type AgentsTree } from '@shared/ipc/schema/layout';
import { createOpenAgents, foldsOf, openOf } from './open-agents';

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;
const t = (s: string) => s as TaskId;
const one = (session: string, open: string[], card: boolean | null = null, earlier: boolean | null = null) => ({ session, open, card, earlier });

let answer: (value: unknown) => void;
const invoke = vi.fn();
const store = (delay = 0) => createOpenAgents({ invoke: invoke as never }, delay);
const written = () => invoke.mock.calls.filter(([name]) => name === 'layout.set').map(([, input]) => (input as { value: AgentsTree }).value);
const settle = () => vi.advanceTimersByTimeAsync(5); // the clock is the test's: a busy machine cannot put the look before the write

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockReset();
  invoke.mockImplementation((name: string) => (name === 'layout.get' ? new Promise((resolve) => (answer = (value) => resolve({ ok: true, value: { value } }))) : Promise.resolve({ ok: true })));
});

afterEach(() => void vi.useRealTimers());

describe('the branches', () => {
  it('a toggle opens a parent and the next closes it, each session on its own', () => {
    const agents = store();
    agents.getState().toggle(A, t('p1'));
    agents.getState().toggle(A, t('p2'));
    const ofA = openOf(agents.getState(), A);
    expect([...ofA]).toEqual(['p1', 'p2']);
    agents.getState().toggle(B, t('p1'));
    expect(openOf(agents.getState(), A), 'the same object while the session’s own is unchanged').toBe(ofA);
    agents.getState().toggle(A, t('p1'));
    expect([...openOf(agents.getState(), A)]).toEqual(['p2']);
    expect(openOf(agents.getState(), 'c' as AppSessionId)).toBe(openOf(agents.getState(), 'd' as AppSessionId));
  });

  it('all open is these and no other; all closed is none', () => {
    const agents = store();
    agents.getState().toggle(A, t('gone'));
    agents.getState().setAll(A, [t('p1'), t('p2')]);
    expect([...openOf(agents.getState(), A)]).toEqual(['p1', 'p2']);
    agents.getState().setAll(A, []);
    expect(openOf(agents.getState(), A).size).toBe(0);
  });
});

describe('across restarts', () => {
  it('reads once, and an act before the read answered is applied over what it brings', async () => {
    const agents = store();
    void agents.getState().load();
    agents.getState().toggle(A, t('p2'));
    agents.getState().fold(A, { card: false });
    answer({ version: 1, sessions: [one(A, ['p1'], null, true), one(B, ['q'])] });
    await settle();
    expect(invoke.mock.calls.filter(([name]) => name === 'layout.get')).toHaveLength(1);
    expect([...openOf(agents.getState(), A)]).toEqual(['p1', 'p2']);
    expect(foldsOf(agents.getState(), A)).toEqual({ card: false, earlier: true });
    expect(written()).toEqual([{ version: 1, sessions: [one(B, ['q']), one(A, ['p1', 'p2'], false, true)] }]);
  });

  it('writes the branches and sessions changed last, and none that is as it was at first', async () => {
    const agents = store();
    void agents.getState().load();
    answer(null);
    await settle();
    agents.getState().setAll(A, Array.from({ length: AGENTS_TREE_BRANCHES_MAX + 1 }, (_, i) => t(`p${i}`)));
    agents.getState().toggle(B, t('q'));
    agents.getState().toggle(B, t('q'));
    await settle();
    expect(written().at(-1)!.sessions.map(({ session, open }) => [session, open.length, open[0]])).toEqual([[A, AGENTS_TREE_BRANCHES_MAX, 'p1']]);
    for (let i = 0; i <= AGENTS_TREE_SESSIONS_MAX; i++) agents.getState().toggle(`s${i}` as AppSessionId, t('p'));
    await settle();
    expect(written().at(-1)!.sessions.map(({ session }) => session)).toEqual(Array.from({ length: AGENTS_TREE_SESSIONS_MAX }, (_, i) => `s${i + 1}`));
  });

  it('a value it cannot read is every branch closed', async () => {
    const agents = store();
    void agents.getState().load();
    answer({ version: 9 });
    await settle();
    expect(openOf(agents.getState(), A).size).toBe(0);
  });
});
