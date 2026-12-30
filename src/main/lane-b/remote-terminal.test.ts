// The record of a session a terminal holds on another machine, as main follows it
// (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md): asked only for a tab and only of a machine that
// serves it, told to the window with the reason where there is none, and named by the session's own id in the window and
// by the record's at the machine, whatever goes between them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { endableClientRef } from '@shared/ipc/client';
import { FATES_CAPABILITY, TERMINAL_RECORDS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { CommandName, EventName, EventPayload } from '@shared/ipc/schema';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { validateEventPayload } from '@shared/ipc/validate';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { record } from '../../../test/support/builders';
import type { MainContext } from '../ipc/router';
import { dispatchOverLink } from '../machines/remote/dispatch';
import { createRemoteLaneB, routeLaneB } from './remote';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
/** The engine session a terminal holds there, and the app session its machine's index keeps the record under. */
const E = '5eed0000-0000-4000-8000-00000000000e';
const P = 'app-term';
const REPO = '/work/repo';
const SERVES = ['rl2.executor.machine', 'rl2.call-session', 'rl2.feeds', TERMINAL_RECORDS_CAPABILITY];
const theirs = (over: Partial<SessionRecord> = {}): SessionRecord => ({ ...record(P), engineSessionId: E as SessionRecord['engineSessionId'], directory: REPO, ...over });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const tabsOf = (...sessions: string[]) => {
  const tabs = sessions.map((id) => ({ id: `session:${id}`, kind: 'session', appSessionId: addressOf(MINI, id), pinned: false }));
  return { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: tabs.length === 0 ? [] : [{ tabs, activeTabId: tabs[0].id }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
};

/** `reply`: the machine's first answer to the record's ask, which goes out as the lab is made. */
function lab({ peers = SERVES, tabs = [E] as string[], reply = { ok: true, output: theirs() } as { ok: true; output: unknown } | { ok: false; error: { code: string } } } = {}) {
  let link: FakeLink = new FakeLink();
  link.peers = peers;
  const serve = (to: FakeLink) => {
    to.answers.set('session.terminalRecord', () => reply);
    to.answers.set('session.get', () => reply);
  };
  serve(link);
  let open = tabsOf(...tabs);
  const layoutListeners = new Set<(key: string) => void>();
  const remoteListeners = new Set<(machines: readonly MachineRef[]) => void>();
  const lanes = new Map<string, 'A' | 'B'>([[E, 'A']]);
  let reached = true;
  const emitted: Array<{ name: EventName; payload: Record<string, unknown> }> = [];
  const adapter = createRemoteLaneB({
    local: LOCAL,
    layout: { get: () => open as never, onChange: (listener) => (layoutListeners.add(listener as never), () => void layoutListeners.delete(listener as never)) },
    remote: (machine) => (machine === MINI && reached ? link : null),
    onRemote: (listener) => (remoteListeners.add(listener), () => void remoteListeners.delete(listener)),
    laneOf: (_machine, session) => lanes.get(session) ?? null,
    emit: (_machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ name, payload: payload as Record<string, unknown> });
    },
    log: () => {},
  });
  const route = routeLaneB((_machine, name, input, ctx) => dispatchOverLink(link, name, input, ctx.session), (machine) => (machine === MINI && reached ? link : null), adapter);
  const ctx: MainContext = { client: endableClientRef('page-1'), target: MINI, session: E as AppSessionId };
  return {
    adapter,
    emitted,
    lanes,
    get link() {
      return link;
    },
    answers: (output: unknown) => void (reply = { ok: true, output }),
    cmd: (name: string, input: unknown) => route(MINI, name as CommandName, input, ctx),
    setTabs(...next: string[]) {
      open = tabsOf(...next);
      for (const listener of layoutListeners) listener('main.tabs');
    },
    /** The machine's link gone from the roster, and one made again. */
    unreach() {
      reached = false;
      for (const listener of remoteListeners) listener([]);
    },
    reach(next: FakeLink) {
      next.peers = SERVES;
      serve(next);
      link = next;
      reached = true;
      for (const listener of remoteListeners) listener([MINI]);
    },
    words: () => emitted.filter((e) => e.name === 'remote.terminal').map((e) => e.payload as unknown as EventPayload<'remote.terminal'>),
    asked: (name = 'session.terminalRecord') => link.calls.filter((c) => c.name === name),
    feeds: () => link.open().filter((s) => s.request.feed === 'checkout'),
  };
}
type Lab = ReturnType<typeof lab>;
const settled = () => vi.advanceTimersByTimeAsync(0);
async function held(l: Lab): Promise<void> {
  await settled();
  l.feeds()[0].sink.subbed('snapshot', { epoch: 'checkout:boot', seq: 0 });
  await settled();
}
const event = (l: Lab, name: string, payload: unknown) => l.feeds()[0].sink.event({ epoch: 'checkout:boot', seq: 1 }, { name, payload });

describe('a terminal session’s record from its machine', () => {
  it('is asked for a tab, told under the session’s own id, and followed on its checkout feed', async () => {
    const l = lab();
    expect(l.words().map((w) => [w.appSessionId, w.standing, w.record])).toEqual([[E, 'reading', null]]);
    await held(l);
    expect(l.asked()).toEqual([{ name: 'session.terminalRecord', input: { session: E } }]);
    expect(l.words().at(-1)).toMatchObject({ standing: 'held', record: { appId: E, engineSessionId: E, directory: REPO } });
    expect(l.feeds().map((s) => s.request)).toEqual([{ session: { lane: 'B', id: P }, feed: 'checkout' }]);
    event(l, 'session.changed', { record: theirs({ directory: '/work/other' }), cause: 'update', revision: 2 });
    expect(l.words().at(-1)).toMatchObject({ standing: 'held', record: { appId: E, directory: '/work/other' } });
    expect(l.emitted.some((e) => e.name === 'session.changed')).toBe(false); // the window's own records keep their meaning
  });

  it('reads what became of the session’s messages by its record there, and tells their change under the session’s own id (RW10 G7)', async () => {
    const l = lab({ peers: [...SERVES, FATES_CAPABILITY] });
    await held(l);
    const answer = { session: E, messages: [] };
    l.link.answers.set('session.fates', () => ({ ok: true, output: answer }));
    expect(await l.cmd('session.fates', { appSessionId: E })).toEqual({ ok: true, value: answer });
    expect(l.asked('session.fates')).toEqual([{ name: 'session.fates', input: { appSessionId: P } }]);
    event(l, 'session.fatesChanged', { appSessionId: P });
    event(l, 'session.fatesChanged', { appSessionId: 'app-other' });
    expect(l.emitted.filter((e) => e.name === 'session.fatesChanged').map((e) => e.payload)).toEqual([{ appSessionId: E }]);
  });

  it('asks nothing and opens nothing for a session no tab holds, and lets both go after the linger', async () => {
    const l = lab({ tabs: [] });
    await settled();
    expect([l.link.calls, l.link.subs]).toEqual([[], []]);
    l.setTabs(E);
    await held(l);
    expect(l.feeds()).toHaveLength(1);
    l.setTabs();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.feeds()).toEqual([]);
    const calls = l.link.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(l.link.calls).toHaveLength(calls);
  });

  it('asks nothing of a machine that does not list the capability, and says it is too old; asks once one that does is on the link', async () => {
    const l = lab({ peers: SERVES.filter((name) => name !== TERMINAL_RECORDS_CAPABILITY) });
    await settled();
    expect(l.words().at(-1)).toEqual({ appSessionId: E, standing: 'too-old', record: null });
    await vi.advanceTimersByTimeAsync(600_000);
    expect([l.asked(), l.feeds()]).toEqual([[], []]);
    l.link.relink(SERVES);
    await settled();
    expect(l.words().at(-1)).toMatchObject({ standing: 'held' });
  });

  it('asks again, ever slower, while its machine has no record of it or the read fails, and holds it once it answers', async () => {
    const l = lab({ reply: { ok: true, output: null } });
    await settled();
    expect(l.words().at(-1)).toMatchObject({ standing: 'not-known', record: null });
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(l.asked()).toHaveLength(2);
    l.link.answers.set('session.terminalRecord', () => ({ ok: false, error: { code: 'internal' } }));
    await vi.advanceTimersByTimeAsync(1);
    expect(l.asked()).toHaveLength(3);
    expect(l.words().at(-1)).toMatchObject({ standing: 'failed', record: null });
    l.link.answers.set('session.terminalRecord', () => ({ ok: true, output: theirs() }));
    await vi.advanceTimersByTimeAsync(8_000);
    expect(l.words().at(-1)).toMatchObject({ standing: 'held' });
  });

  it('keeps the last record while the machine is away, and none once it left the roster, until its answer over the next link (RW4)', async () => {
    const l = lab();
    await held(l);
    l.link.set('down');
    expect(l.words().at(-1)).toMatchObject({ standing: 'away', record: { directory: REPO } });
    l.link.set('up');
    l.link.relink();
    await settled();
    expect(l.words().at(-1)).toMatchObject({ standing: 'held' });
    l.unreach();
    expect(l.words().at(-1)).toMatchObject({ standing: 'away', record: null });
    l.reach(new FakeLink());
    expect(l.words().at(-1)).toMatchObject({ record: null });
    await settled();
    expect(l.words().at(-1)).toMatchObject({ standing: 'held' });
  });

  it('lets the record go when the member’s rank does, and when it moves to another engine session', async () => {
    const l = lab();
    await held(l);
    l.link.answers.set('session.terminalRecord', () => ({ ok: false, error: { code: 'grade' } }));
    l.feeds()[0].sink.ended('removed');
    await settled();
    expect(l.words().at(-1)).toEqual({ appSessionId: E, standing: 'no-access', record: null });

    const moved = lab();
    await held(moved);
    moved.answers(null);
    event(moved, 'session.changed', { record: theirs({ engineSessionId: 'eng-next' as SessionRecord['engineSessionId'] }), cause: 'update', revision: 2 });
    await settled();
    expect(moved.words().at(-1)).toMatchObject({ standing: 'not-known', record: null });
    expect(moved.feeds()).toEqual([]);
  });

  it('answers the page’s own read from what it holds, saying the session’s word again, with nothing sent', async () => {
    const l = lab();
    await held(l);
    const [words, calls] = [l.words().length, l.link.calls.length];
    expect(await l.cmd('session.get', { appSessionId: E })).toMatchObject({ ok: true, value: { appId: E, directory: REPO } });
    expect([l.words().length, l.link.calls.length]).toEqual([words + 1, calls]);
  });
});

describe('the two names of the session', () => {
  it('goes to the machine as the record’s in a request and in the session a git read names, and comes back as its own', async () => {
    const l = lab();
    await held(l);
    l.link.answers.set('files.list', () => ({ ok: true, output: { root: REPO, path: REPO, entries: [], truncated: false } }));
    l.link.answers.set('artifacts.list', () => ({ ok: true, output: { artifacts: [] } }));
    l.link.answers.set('git.branches', () => ({ ok: true, output: { current: 'main', branches: [] } }));
    await l.cmd('files.list', { appSessionId: E });
    await l.cmd('artifacts.list', { filter: { appSessionId: E } });
    await l.cmd('git.branches', { directory: REPO });
    const sent = l.link.calls.slice(-3);
    expect(sent[0]).toMatchObject({ name: 'files.list', input: { appSessionId: P } });
    expect(sent[1]).toMatchObject({ name: 'artifacts.list', input: { filter: { appSessionId: P } } });
    expect(sent[2]).toMatchObject({ name: 'git.branches', session: { lane: 'B', id: P } });
    event(l, 'files.changed', { appSessionId: P, path: `${REPO}/a.ts`, kind: 'changed' });
    expect(l.emitted.at(-1)).toMatchObject({ name: 'files.changed', payload: { appSessionId: E, path: `${REPO}/a.ts` } });
    event(l, 'fs.tasksChanged', { listId: E });
    expect(l.emitted.at(-1)).toEqual({ name: 'fs.tasksChanged', payload: { listId: E } });
  });

  it('uses the terminal’s address for drafts before its record arrives, and never sends them to an older host', async () => {
    const modern = lab({ peers: [...SERVES, 'rl2.terminal-tools'] });
    modern.link.answers.set('session.terminalDraft.get', () => ({ ok: true, output: null }));
    modern.link.onAct = (act) => act.settle({ state: 'done', result: { cleared: 'stamped' } });
    expect(await modern.cmd('session.drafts.get', { appSessionId: E })).toEqual({ ok: true, value: null });
    expect(modern.asked('session.terminalDraft.get')).toEqual([{ name: 'session.terminalDraft.get', input: { session: E } }]);
    await held(modern);
    const input = { appSessionId: E, draft: null, replaces: 'v1' };
    expect(await modern.cmd('session.drafts.set', input)).toEqual({ ok: true, value: undefined });
    expect(await modern.cmd('session.terminalDraft.set', { session: E, draft: null, replaces: 'v1' })).toEqual({ ok: true, value: { cleared: 'stamped' } });
    expect(modern.link.acts.at(-1)?.request).toMatchObject({ action: 'session.terminalDraft.set', args: { session: E, draft: null, replaces: 'v1' }, requires: 'rl2.terminal-tools' });
    const old = lab();
    await held(old);
    expect(await old.cmd('session.drafts.get', { appSessionId: E })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(await old.cmd('session.drafts.set', input)).toMatchObject({ ok: false });
    expect(old.link.acts).toEqual([]);
    expect(old.link.calls.filter((call) => /draft/i.test(call.name))).toEqual([]);
  });

  it('stays the session’s own for what the record does not serve, and for its conversation', async () => {
    const l = lab();
    await held(l);
    for (const [name, input] of [['session.promptHistory', { appSessionId: E }], ['fs.subagents', { appSessionId: E }]] as const) {
      await l.cmd(name, input);
      expect(l.link.calls.at(-1)).toMatchObject({ name, input: { appSessionId: E } });
    }
  });

  it('keeps its feed while a tab of the record’s own name, from before a terminal took the session over, closes', async () => {
    const l = lab({ tabs: [E, P] });
    await held(l);
    expect(l.feeds()).toHaveLength(1);
    l.setTabs(E);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.feeds()).toHaveLength(1);
    l.setTabs();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.feeds()).toEqual([]);
  });

  it('is the machine’s own again once its MAWS runs the session: what it says of the record’s id is left as it is', async () => {
    const l = lab();
    await held(l);
    l.lanes.set(P, 'B');
    event(l, 'files.changed', { appSessionId: P, path: `${REPO}/a.ts`, kind: 'changed' });
    expect(l.emitted.at(-1)).toMatchObject({ name: 'files.changed', payload: { appSessionId: P } });
  });
});
