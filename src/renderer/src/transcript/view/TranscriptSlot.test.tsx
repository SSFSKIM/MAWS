// The actions registry and the TranscriptSlot (C8's ask, Public surface): each later child contributes its callbacks
// from its own block; the slot mounts one Transcript over the session's IPC source with those callbacks merged over the
// defaults, and re-renders when they change.
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import { askSteerText } from '@shared/maws/ask';
import type { AskAnswer, AskQuestion } from '@shared/maws/tools';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { OTHER_MACHINE, TEST_MACHINE, at } from '../../../../../test/support/machine';
import { item, record, remoteRow } from '../../../../../test/support/builders'; // P5 O9 M9; UX wave U1b: item; Peers round 2: record
import { Chain, SESSION } from '../../lane-a/test-support/chain-rows'; // P5 O9 M9
import { holdRemoteTranscript, remoteTranscriptOf, resetRemoteTranscripts } from '../../lane-a/remote-source'; // P5 O9 M9; Peers round 2: a holder that is no view
import { resetServedFor } from '../../sessions/share/served-for'; // Peers, scalpel-1#1
import { connectReaderGrades } from '../../sessions/share/reader-connect'; // Peers round 2: a lane B record's reader is noted
import { laneAState } from '../../lane-a/test-support/lane-a-state'; // P5 O9
import { resetLaneAWatches, watchLaneA } from '../../lane-a/watches'; // P5 O9
import { applyLaneAState, resetLaneAStore } from '../../stores/lane-a'; // P5 O9
import { resetQueueStore } from '../../stores/queue';
import { useAttention } from '../../stores/attention'; // UX wave U1b
import { useSessions } from '../../stores/sessions';
import { useMachines } from '../../stores/machines'; // 2026-11-06
import { applyTaskEvents, emptyGraph } from '../../tools/agents/model/task-graph';
import { useTaskGraph } from '../../tools/agents/store';
import { DEFAULT_ACTIONS, registerRequestRenderer, registerTranscriptActions, TranscriptSlot, useTranscriptStore } from '../index';
import { chunksSettled } from '../lazy'; // the U4a landing's unit shard
import { BASH_RESULT, builder, request, task, tool, uuid } from '../model/test-events';
import type { Row } from '../model/rows';
import { registeredActions } from './registry';
import { peerActions, viewLaneOf } from './TranscriptSlot'; // UX wave U2b; Peers M3: peerActions
import { resetOwnerChannelStore, useOwnerChannelStore } from '../../stores/owner-channel'; // UX wave U2b
import { useSettings } from '../../stores/settings'; // UX wave U2b
import { noteOwnPrompt, resetReader } from '../../sessions/share/reader'; // board 525
import { loadUxwaveJournal } from '../../../../../test/support/fixtures'; // UX wave U4a
import { journalToEvents } from '../dev/journal'; // UX wave U4a

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  // happy-dom has no layout: a viewport for the scroller and a height per row, so the virtualiser mounts rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

// No case waits on a clock (L79). The slot renders through its lazy chunk (`lazy.tsx`), whose first import is real
// module loading that the machine's load can stretch past any poll's deadline, so the chunk is loaded before the cases:
// the hook waits on lazy.tsx's own `chunksSettled`, since an import of the chunk's modules can resolve with a module
// still evaluating (lazy.tsx's comment), and the slot then drew nothing in any case (the U4a landing's unit shard).
// After that, everything a render or an event sets off is promise-chained (the fake IPC's answers, the store's batches,
// React's renders and effects): `settle` drains it inside act by yielding the event loop once, and the expectation is
// read once, so load can slow a case but not fail it. The hook's own work is the chunk's first load (real module loading
// and transform), which in a full unit shard has taken 6 to 10 seconds under the compiled project, at the hook's
// 10-second default: it gets a limit of its own, 60 seconds, and a load that never settles still fails there.
beforeAll(async () => {
  await Promise.all([chunksSettled, import('../../lane-a/view/RemoteTranscriptSlot') /* P5 O9 M9 */, import('../../lane-a/view/RemoteAgentTranscript') /* 2026-11-06 */]);
}, 60_000);
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const disposers: (() => void)[] = [];
const register = (partial: Parameters<typeof registerTranscriptActions>[0]) => {
  const dispose = registerTranscriptActions(partial);
  disposers.push(dispose);
  return dispose;
};
afterEach(() => {
  cleanup();
  for (const dispose of disposers.splice(0)) dispose();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  resetQueueStore();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('registerTranscriptActions', () => {
  it('merges registrations over the defaults: a later registration of a key wins, its disposer restores the earlier one, a disposed key falls back to the default', () => {
    expect(registeredActions()).toEqual(DEFAULT_ACTIONS);
    const openFile = vi.fn();
    const openSubagent = vi.fn();
    const later = vi.fn();
    register({ openFile });
    register({ openSubagent });
    expect(registeredActions()).toMatchObject({ openFile, openSubagent, loadSpill: DEFAULT_ACTIONS.loadSpill });
    const disposeLater = register({ openFile: later });
    expect(registeredActions().openFile).toBe(later);
    disposeLater();
    disposeLater(); // a disposer runs once
    expect(registeredActions().openFile).toBe(openFile);
    disposers.shift()!();
    expect(registeredActions().openFile).toBe(DEFAULT_ACTIONS.openFile);
    expect(registeredActions().openSubagent).toBe(openSubagent);
    expect(registeredActions()).toBe(registeredActions()); // stable between changes
  });
});

describe('TranscriptSlot', () => {
  const APP = at('app-slot' as AppSessionId);
  const EMPTY = { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [] };
  function history(): SessionEvent[] {
    const b = builder();
    b.turn('u1', 'Open the file');
    b.text('m1', 0, 'See [the file](src/a.ts).');
    b.end(['u1']);
    return b.events;
  }

  it('renders the session’s rows from its IPC source, with every registered action reaching the rendered Transcript', async () => {
    const invoke = vi.fn((name: string) =>
      Promise.resolve(
        name === 'session.events'
          ? { ok: true, value: { events: history(), lastSeq: 3, complete: true } }
          : name === 'session.appEvents'
            ? { ok: true, value: { events: [] } }
            : name === 'session.queue.list'
              ? { ok: true, value: EMPTY }
              : { ok: false, error: { code: 'internal', message: 'unexpected' } },
      ),
    );
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={APP} className="slot" />);
    await settle();
    expect(screen.getByRole('region', { name: 'Your message' })).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith('session.events', { appSessionId: bareOf(APP), afterSeq: null, limit: null, provisional: true }, TEST_MACHINE); // tail-first: a session on this machine
    expect(document.querySelector('[data-kind="assistant_text"]')?.textContent).toContain('See the file');

    const editAndResubmit = vi.fn();
    const openFile = vi.fn();
    act(() => {
      register({ editAndResubmit });
      register({ openFile });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit', description: 'Edit here · Send rewinds this session to this message' })); // ticket 815: its tip
    expect(editAndResubmit).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector<HTMLElement>('[data-chip="path"]')!);
    expect(openFile).toHaveBeenCalledWith('src/a.ts', undefined, APP, { main: false });

    const again = vi.fn();
    let dispose = () => {};
    act(() => {
      dispose = register({ openFile: again });
    });
    fireEvent.click(document.querySelector<HTMLElement>('[data-chip="path"]')!);
    expect(again).toHaveBeenCalledTimes(1);
    act(() => dispose());
    fireEvent.click(document.querySelector<HTMLElement>('[data-chip="path"]')!);
    expect(openFile).toHaveBeenCalledTimes(2);
  });

  // Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7): a peer's mount says what it may do to the
  // session. On a real editable bubble and a real receipt of a file edit: no Edit and no Restore files on either mount
  // (and no rewind interface installed), while a mount with no option draws both.
  it.each([undefined, 'peer-live', 'peer-read-only'] as const)('a mount of %s draws Edit and Restore files only with no peer option', async (mount) => {
    const b = builder();
    b.turn('u1', 'Open the file');
    b.text('m1', 0, 'Opened.');
    b.end(['u1']);
    b.turn('u2', 'Edit the file');
    b.toolUse('e1', 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' });
    b.result('e1', 'done');
    b.text('m2', 0, 'Edited.');
    b.end(['u2']);
    const events = b.events;
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY : name === 'session.appEvents' ? { events: [] } : { events, lastSeq: 9, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    const id = at(`app-slot-mount-${mount ?? 'none'}` as AppSessionId);
    const editAndResubmit = vi.fn();
    act(() => void register({ editAndResubmit }));
    render(<TranscriptSlot appSessionId={id} {...(mount && { mount })} />);
    await settle();
    expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(2);
    expect(screen.queryAllByRole('button', { name: 'Edit' }).length > 0).toBe(mount === undefined);
    for (const summary of screen.getAllByRole('button', { name: 'Turn summary' })) fireEvent.click(summary);
    expect(screen.queryAllByRole('button', { name: 'Restore files to before this turn' })).toHaveLength(mount === undefined ? 1 : 0);
    expect(editAndResubmit).not.toHaveBeenCalled();
  });

  // Peers M3 (§7; the review's finding 3): an artifact of the peer's opens from its conversation, and none is restored
  // from it; the delete row draws its Undo only with the action (rows/Artifact.tsx), which neither mount keeps
  it('keeps an artifact’s opening on a peer’s mount and withholds its Undo', () => {
    const kept = peerActions({ openArtifact: vi.fn(), undeleteArtifact: vi.fn(async () => null) });
    expect(kept.openArtifact).toBeDefined();
    expect('undeleteArtifact' in kept).toBe(false);
  });

  // The word cut (T20): the session's own folder is not named, so a call that ran in the record's worktree checkout names
  // no folder, and one that ran elsewhere names its own: the record's folder reached the transcript
  it('tells the Transcript where the session runs, from its record: a shell call that ran in the worktree’s checkout names no folder', async () => {
    const id = at('app-slot-shell' as AppSessionId);
    const b = builder();
    b.turn('u1', 'List it');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    Object.assign(b.events.at(-1)!, { cwd: '/w/project-wt' }); // read from rows: the worktree's checkout
    b.result('t1', 'a', { structured: BASH_RESULT('a') });
    b.toolUse('t2', 'Bash', { command: 'pwd' });
    Object.assign(b.events.at(-1)!, { cwd: '/w/project' }); // read from rows: another folder
    b.result('t2', 'b', { structured: BASH_RESULT('b') });
    b.end(['u1']);
    const records = useSessions.getState().records;
    act(() => useSessions.setState({ records: new Map([[id, { directory: '/w/project-wt', worktree: { path: '/w/project-wt', branch: 'wt' }, holder: { kind: 'self' } } as unknown as SessionRecord]]) }));
    onTestFinished(() => useSessions.setState({ records }));
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 3, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={id} />);
    await settle();
    expect(useTranscriptStore.getState().entries[id]?.phase).toBe('live');
    act(() => useTranscriptStore.getState().expandAll(id, { cells: true }));
    await settle();
    expect([...document.querySelectorAll('.transcript-shell')].map((shell) => shell.querySelector('.transcript-shell-meta')?.textContent ?? null)).toEqual([null, 'cwd /w/project']);
  });

  // UX wave U8c-2 (M5, §K): the slot hands down the selector's launch folder and the agent's folder while the session is
  // in its launch folder, and neither while it reads moved. A call whose event carries no folder (live) names none; a call
  // read from rows names its own unless it ran in one of the two (the word cut, T20). Invented folders.
  it('hands down the launch folder and the agent’s folder while the session is there, and neither while it reads moved', async () => {
    const shells = () => {
      const b = builder();
      b.turn('u1', 'List it');
      b.toolUse('t1', 'Bash', { command: 'ls' }); // live: no folder
      b.result('t1', 'a', { structured: BASH_RESULT('a') });
      b.toolUse('t2', 'Bash', { command: 'git status' });
      Object.assign(b.events.at(-1)!, { cwd: '/repo/packages/app' }); // read from rows: the agent's sub-folder
      b.result('t2', 'b', { structured: BASH_RESULT('b') });
      b.toolUse('t3', 'Bash', { command: 'pwd' });
      Object.assign(b.events.at(-1)!, { cwd: '/repo' }); // read from rows: the launch folder
      b.result('t3', 'c', { structured: BASH_RESULT('c') });
      b.end(['u1']);
      return b.events;
    };
    const lines = async (key: string, record: Partial<SessionRecord>) => {
      const id = at(key as AppSessionId);
      const events = shells();
      const records = useSessions.getState().records;
      act(() => useSessions.setState({ records: new Map([[id, { directory: '/repo', worktree: null, holder: { kind: 'self' }, ...record } as unknown as SessionRecord]]) }));
      onTestFinished(() => useSessions.setState({ records }));
      const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY : name === 'session.appEvents' ? { events: [] } : { events, lastSeq: events.length, complete: true } }));
      window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
      const view = render(<TranscriptSlot appSessionId={id} />);
      await settle();
      expect(useTranscriptStore.getState().entries[id]?.phase).toBe('live');
      act(() => useTranscriptStore.getState().expandAll(id, { cells: true }));
      await settle();
      const shown = [...document.querySelectorAll('.transcript-shell')].map((shell) => shell.querySelector('.transcript-shell-meta')?.textContent ?? null);
      view.unmount();
      return shown;
    };
    // in the launch folder, the agent in a sub-folder of its checkout (not a move)
    const there = { agentFolder: { checkout: '/repo', cwd: '/repo/packages/app', branch: 'main', linked: false } };
    expect(await lines('app-slot-shell-there', there)).toEqual([null, null, null]);
    // moved by `cd` into a worktree: the live call names no folder, each row its own
    const moved = { agentFolder: { checkout: '/repo/.claude/worktrees/w1', cwd: '/repo/.claude/worktrees/w1', branch: 'w1', linked: true } };
    expect(await lines('app-slot-shell-moved', moved)).toEqual([null, 'cwd /repo/packages/app', 'cwd /repo']);
  });

  // A child agent's shell may have run in its own worktree, so its transcript names no directory it cannot vouch for.
  it('tells a child agent’s Transcript no session directory', async () => {
    const id = at('app-slot-child-shell' as AppSessionId);
    const agent = 'agent-shell' as AgentId;
    const c = builder();
    c.turn('c1', 'List it');
    c.toolUse('t1', 'Bash', { command: 'ls' });
    c.result('t1', 'a', { structured: BASH_RESULT('a') });
    c.end(['c1']);
    const events = c.events.map((event) => ({ ...event, agentId: agent }));
    const records = useSessions.getState().records;
    act(() => useSessions.setState({ records: new Map([[id, { directory: '/w/project', worktree: null, holder: { kind: 'self' } } as unknown as SessionRecord]]) }));
    onTestFinished(() => useSessions.setState({ records }));
    const invoke = vi.fn((name: string) =>
      Promise.resolve(
        name === 'session.events' || name === 'session.appEvents' ? { ok: true, value: { events: [], lastSeq: 0, complete: true } } : { ok: true, value: { events, complete: true } },
      ),
    );
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={id} agentId={agent} />);
    const key = `${id}:${agent}`;
    await settle();
    expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live');
    act(() => useTranscriptStore.getState().expandAll(key, { cells: true }));
    await settle();
    expect(document.querySelector('.transcript-shell')).not.toBeNull();
    expect(document.querySelector('.transcript-shell-meta')).toBeNull();
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain('session.queue.list'); // a child's transcript has no queue
  });

  // L197: a child agent's transcript holds none of its siblings' Agent calls, so a SendMessage to one names it from the
  // session's task graph (what the store holds; the slot opens no watch of its own), pushed again only when the agents
  // it names change.
  it('names an agent the transcript never launched from the session’s task graph, and re-pushes only when the agents change', async () => {
    const id = at('app-slot-child-lookup' as AppSessionId);
    const agent = 'agent-writer' as AgentId;
    const c = builder();
    c.turn('c1', 'Coordinate');
    c.toolUse('s1', 'SendMessage', { to: 'a912e224', message: 'ready?' });
    c.end(['c1']);
    const events = c.events.map((event) => ({ ...event, agentId: agent }));
    const invoke = vi.fn((name: string) =>
      Promise.resolve(
        name === 'session.events' || name === 'session.appEvents' ? { ok: true, value: { events: [], lastSeq: 0, complete: true } } : { ok: true, value: { events, complete: true } },
      ),
    );
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    const entries = useTaskGraph.getState().entries;
    onTestFinished(() => useTaskGraph.setState({ entries }));
    const g = builder();
    g.emit('subagent.started', { taskId: task('a912e224'), toolUseId: tool('ag9'), description: 'Survey src', subagentType: 'Explore', isBackground: true, spawnDepth: 1, prompt: 'go' });
    const graph = (more: Parameters<typeof applyTaskEvents>[1] = []) => applyTaskEvents(applyTaskEvents(emptyGraph(), g.events), more);
    const put = (next: ReturnType<typeof graph>) => act(() => useTaskGraph.setState({ entries: new Map([[id, { ...(useTaskGraph.getState().entries.get(id) ?? { phase: 'live', launchId: null, lastSeq: null, error: null, disk: { agents: null, runs: null, error: null, runsError: null }, pendingStops: new Map() }), graph: next }]]) }));
    render(<TranscriptSlot appSessionId={id} agentId={agent} />);
    const key = `${id}:${agent}`;
    await settle();
    const sent = () => {
      act(() => useTranscriptStore.getState().expandAll(key));
      return useTranscriptStore.getState().rows(key).find((row) => row.kind === 'agent_message')?.text;
    };
    expect(sent()).toBe('@a912e224: ready?'); // no graph yet; UX wave U3 (O-12): the message line's words
    put(graph());
    expect(sent()).toBe('Survey src: ready?');
    const lookup = useTranscriptStore.getState().entries[key]!.state.agents;
    g.emit('subagent.progress', { taskId: task('a912e224'), description: 'Reading one.txt', usage: { totalTokens: 10, toolUses: 1, durationMs: 5 }, lastToolName: 'Read', summary: null });
    put(graph()); // the graph changed, the agents it names did not
    expect(useTranscriptStore.getState().entries[key]!.state.agents).toBe(lookup);
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain('fs.subagents'); // no watch of its own
  });

  // The held tail and the withdrawn-steer filter read C7's queue store, which the slot attaches itself: a session's
  // transcript shown without its composer follows the queue as it changes, and lets it go when it unmounts.
  it('attaches the session’s queue itself: mounted alone, its held tail follows the queue’s events', async () => {
    const id = at('app-slot-queue' as AppSessionId);
    const b = builder();
    b.turn('u1', 'Start the work');
    b.text('m1', 0, 'Working on it.');
    const held = (queueId: string, content: string) => ({ queueId, appSessionId: bareOf(id), content, createdAt: '2026-10-01T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false });
    const listeners = new Set<(payload: unknown) => void>();
    const invoke = vi.fn((name: string) =>
      Promise.resolve({
        ok: true,
        value: name === 'session.queue.list' ? { ...EMPTY, entries: [held('q-1', 'Then run the tests')] } : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 3, complete: true },
      }),
    );
    const on = vi.fn((name: string, listener: (payload: unknown) => void) => {
      if (name !== 'session.queue') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    });
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    const { unmount } = render(<TranscriptSlot appSessionId={id} />);
    const heldTexts = () => [...document.querySelectorAll('[data-pending="held"]')].map((bubble) => bubble.querySelector('[data-bubble]')?.textContent);
    await settle();
    expect(heldTexts()).toEqual(['Then run the tests']);
    expect(invoke).toHaveBeenCalledWith('session.queue.list', { appSessionId: bareOf(id) }, TEST_MACHINE);

    act(() => listeners.forEach((listener) => listener({ appSessionId: bareOf(id), ...EMPTY, entries: [held('q-1', 'Then run the tests'), held('q-2', 'And commit')] })));
    await settle();
    expect(heldTexts()).toEqual(['Then run the tests', 'And commit']);
    act(() => listeners.forEach((listener) => listener({ appSessionId: bareOf(id), ...EMPTY, entries: [held('q-2', 'And commit')] })));
    await settle();
    expect(heldTexts()).toEqual(['And commit']);

    unmount();
    expect(listeners.size).toBe(0); // the last attachment let the queue go
  });

  // UX wave U4a (decision 12): a mount with a stack draws the held messages there, so the slot draws none at its tail,
  // while it still attaches the queue and follows its events.
  it('with a stack (waiting="stacked"), attaches the queue but draws no held bubble at any of its events', async () => {
    const id = at('app-slot-queue-stacked' as AppSessionId);
    const b = builder();
    b.turn('u1', 'Start the work');
    b.text('m1', 0, 'Working on it.');
    const held = (queueId: string, content: string) => ({ queueId, appSessionId: bareOf(id), content, createdAt: '2026-10-01T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false });
    const listeners = new Set<(payload: unknown) => void>();
    const invoke = vi.fn((name: string) =>
      Promise.resolve({
        ok: true,
        value: name === 'session.queue.list' ? { ...EMPTY, entries: [held('q-1', 'Then run the tests')] } : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 3, complete: true },
      }),
    );
    const on = vi.fn((name: string, listener: (payload: unknown) => void) => {
      if (name !== 'session.queue') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    });
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    const { unmount } = render(<TranscriptSlot appSessionId={id} waiting="stacked" />);
    await settle();
    expect(invoke).toHaveBeenCalledWith('session.queue.list', { appSessionId: bareOf(id) }, TEST_MACHINE);
    expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(1); // the turn's own prompt
    expect(document.querySelectorAll('[data-pending="held"]')).toHaveLength(0);
    act(() => listeners.forEach((listener) => listener({ appSessionId: bareOf(id), ...EMPTY, entries: [held('q-1', 'Then run the tests'), held('q-2', 'And commit')] })));
    await settle();
    expect(document.querySelectorAll('[data-pending="held"]')).toHaveLength(0);
    expect(document.body.textContent).not.toContain('Then run the tests');
    unmount();
    expect(listeners.size).toBe(0);
  });

  // L276: an async ask's answer goes out as a `next` steer, which a Stop while it waits for the turn's next tool
  // boundary holds back into MAWS's queue. The steer reached the transcript, so the ask's capsule reads Answered and
  // derive draws no bubble for it; the queued envelope is none at the tail either (it stays queued and sends as it is).
  // A held message that answered no capsule here, an envelope naming another ask included, keeps its bubble.
  it('draws no held bubble for an ask’s answer held back into the queue once its capsule reads Answered', async () => {
    const id = at('app-slot-ask-held' as AppSessionId);
    const questions: AskQuestion[] = [{ id: 'q1', question: 'Which colour?', modality: 'choice', options: [{ label: 'Red' }, { label: 'Blue' }] }];
    const answers: AskAnswer[] = [{ id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] }];
    const envelope = askSteerText('toolu_a', questions, answers);
    const b = builder();
    b.turn('u1', 'Set it up');
    b.toolUse('toolu_a', 'mcp__maws__ask', { blocking: false, questions });
    b.result('toolu_a', [{ type: 'text', text: JSON.stringify({ status: 'asked', askId: 'toolu_a' }) }]);
    b.toolUse('t1', 'Bash', { command: 'sleep 1' });
    b.emit('user.message', { messageUuid: uuid('u2'), content: envelope, isReplay: false, isSynthetic: false, origin: 'human', bash: null }); // the answer's steer
    const held = (queueId: string, content: string) => ({ queueId, appSessionId: bareOf(id), content, createdAt: '2026-10-01T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false });
    const queue = { ...EMPTY, entries: [held('q-1', envelope), held('q-2', 'Then run the tests'), held('q-3', askSteerText('toolu_other', questions, answers))], withdrawn: ['u2'] };
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? queue : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 9, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={id} />);
    await settle();
    expect(useTranscriptStore.getState().rows(id).find((row) => row.kind === 'ask')).toMatchObject({ state: 'answered', answers: answers.map((answer) => ({ ...answer, question: '' })) }); // the steer's block: no question's words (board ticket 711)
    const heldTexts = [...document.querySelectorAll('[data-pending="held"]')].map((bubble) => bubble.querySelector('[data-bubble]')?.textContent ?? '');
    expect(heldTexts).toHaveLength(2);
    expect(heldTexts[0]).toBe('Then run the tests');
    expect(heldTexts[1]).toContain('[MAWS ask toolu_other]');
    expect(document.body.textContent).not.toContain('[MAWS ask toolu_a]');
  });

  it('with a stack (waiting="stacked"), draws no held bubble for an ask’s answer held back into the queue, nor for any other held message', async () => {
    const id = at('app-slot-ask-held-stacked' as AppSessionId);
    const questions: AskQuestion[] = [{ id: 'q1', question: 'Which colour?', modality: 'choice', options: [{ label: 'Red' }, { label: 'Blue' }] }];
    const answers: AskAnswer[] = [{ id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] }];
    const envelope = askSteerText('toolu_a', questions, answers);
    const b = builder();
    b.turn('u1', 'Set it up');
    b.toolUse('toolu_a', 'mcp__maws__ask', { blocking: false, questions });
    b.result('toolu_a', [{ type: 'text', text: JSON.stringify({ status: 'asked', askId: 'toolu_a' }) }]);
    b.toolUse('t1', 'Bash', { command: 'sleep 1' });
    b.emit('user.message', { messageUuid: uuid('u2'), content: envelope, isReplay: false, isSynthetic: false, origin: 'human', bash: null }); // the answer's steer
    const held = (queueId: string, content: string) => ({ queueId, appSessionId: bareOf(id), content, createdAt: '2026-10-01T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false });
    const queue = { ...EMPTY, entries: [held('q-1', envelope), held('q-2', 'Then run the tests'), held('q-3', askSteerText('toolu_other', questions, answers))], withdrawn: ['u2'] };
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? queue : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 9, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={id} waiting="stacked" />);
    await settle();
    expect(useTranscriptStore.getState().rows(id).find((row) => row.kind === 'ask')).toMatchObject({ state: 'answered', answers: answers.map((answer) => ({ ...answer, question: '' })) }); // the steer's block: no question's words (board ticket 711)
    expect(document.querySelectorAll('[data-pending="held"]')).toHaveLength(0);
    expect(document.body.textContent).not.toContain('Then run the tests');
    expect(document.body.textContent).not.toContain('[MAWS ask');
  });

  // UX wave U4a (decision 12; Acceptance 7): the session's pane mounts the slot with a stack, which draws a message while
  // it is unread; the transcript then draws it once it starts, at its place. Over the probes' recorded sessions.
  describe('with a stack (waiting="stacked"), a message is drawn once it is no longer unread', () => {
    const through = (name: string, seq: number) => journalToEvents(loadUxwaveJournal(name).filter((row) => row.seq <= seq));
    let mounts = 0;
    async function mount(events: SessionEvent[], waiting?: 'stacked') {
      const id = at(`app-slot-stacked-${++mounts}` as AppSessionId);
      const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY : name === 'session.appEvents' ? { events: [] } : { events, lastSeq: events.at(-1)?.seq ?? null, complete: true } }));
      window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
      const view = waiting === undefined ? render(<TranscriptSlot appSessionId={id} />) : render(<TranscriptSlot appSessionId={id} waiting={waiting} />);
      await settle();
      return view;
    }
    const bubbles = () =>
      [...document.querySelectorAll('section.transcript-user')].map((section) => ({
        text: section.querySelector('[data-bubble]')?.textContent ?? '',
        caption: section.querySelector('.transcript-user-caption')?.textContent ?? null,
      }));
    const saying = (word: string) => bubbles().filter((bubble) => bubble.text.includes(word));

    it('u4p1-a-seeded-1: after the cut turn closes (46, 47) the waiting message draws no bubble; once it starts (48), one; without a stack, today’s bubble', async () => {
      for (const seq of [40, 46, 47]) {
        const view = await mount(through('u4p1-a-seeded-1', seq), 'stacked');
        expect(saying('PINEAPPLE')).toEqual([]);
        expect(saying('node wait.cjs a1 40')).toHaveLength(1); // the prompt that ran
        view.unmount();
      }
      const started = await mount(through('u4p1-a-seeded-1', 48), 'stacked');
      expect(saying('PINEAPPLE')).toHaveLength(1);
      started.unmount();
      const today = await mount(through('u4p1-a-seeded-1', 47));
      expect(saying('PINEAPPLE')).toHaveLength(1);
      today.unmount();
    });

    it('u4p2-two-1-1: after 51 neither message is drawn; after 55 both, the second as a steer at its place with no caption (the word cut, T42); at 60 one bubble with both texts', async () => {
      const ended = await mount(through('u4p2-two-1-1', 51), 'stacked');
      expect([saying('PINEAPPLE'), saying('MANGO')]).toEqual([[], []]);
      ended.unmount();
      const started = await mount(through('u4p2-two-1-1', 55), 'stacked');
      expect(saying('PINEAPPLE')).toHaveLength(1);
      expect(saying('MANGO')).toEqual([{ text: expect.stringContaining('MANGO'), caption: null }]);
      expect(document.querySelector('section.transcript-user[data-steer]')?.textContent).toContain('MANGO');
      const order = bubbles().map((bubble) => bubble.text);
      expect(order.findIndex((text) => text.includes('PINEAPPLE'))).toBeLessThan(order.findIndex((text) => text.includes('MANGO')));
      started.unmount();
      await mount(through('u4p2-two-1-1', 60), 'stacked');
      const joined = saying('PINEAPPLE');
      expect(joined).toHaveLength(1);
      expect(joined[0]!.text).toContain('MANGO');
      expect(saying('MANGO')).toHaveLength(1);
    });

    it('a steer the engine took into the running turn draws at its place, a steer with no caption (the word cut, T42), never before it started', async () => {
      const b = builder();
      b.turn('u1', 'Count slowly');
      b.text('m1', 0, 'One, two.');
      b.emit('user.message', { messageUuid: uuid('s1'), content: 'Look at b too', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
      const waiting = await mount([...b.events], 'stacked');
      expect(saying('Look at b too')).toEqual([]);
      waiting.unmount();
      b.emit('command.lifecycle', { commandUuid: uuid('s1'), state: 'started' });
      b.text('m2', 0, 'Three, and b.');
      await mount(b.events, 'stacked');
      expect(saying('Look at b too')).toEqual([{ text: 'Look at b too', caption: null }]);
      expect(document.querySelector('section.transcript-user[data-steer]')?.textContent).toContain('Look at b too');
      const texts = [...document.querySelectorAll('[data-kind]')].map((row) => row.textContent ?? '');
      const where = (text: string) => texts.findIndex((row) => row.includes(text));
      expect([where('One, two.') < where('Look at b too'), where('Look at b too') < where('Three, and b.')]).toEqual([true, true]); // where the engine took it
    });
  });

  // UX wave U1b (M3): a waiting prompt is drawn at the transcript's end row, by the latest registered renderer; with none,
  // the row draws nothing (no row draws an empty slot)
  it('draws a waiting prompt at its end row with the latest registered request renderer; its disposer restores the previous one, then nothing', async () => {
    const b = builder();
    b.turn('u1', 'Check it');
    b.toolUse('b1', 'Bash', { command: 'make check' });
    b.emit('permission.requested', { requestId: request('r1'), toolUseId: tool('b1'), toolName: 'Bash', displayName: null, input: { command: 'make check' }, description: null, decisionReasonType: null, suggestions: [], blockedPath: null });
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 3, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    const id = at('app-slot-request' as AppSessionId);
    const waiting = item(id, 'permission', '2026-09-29T09:00:00.000Z', { request: { requestId: request('r1'), toolUseId: tool('b1'), taskId: null, agentId: null } });
    act(() => useAttention.setState({ bySession: new Map([[id, [waiting]]]) }));
    onTestFinished(() => useAttention.setState({ bySession: new Map() }));
    render(<TranscriptSlot appSessionId={id} />);
    const end = () => document.querySelector<HTMLElement>('[data-row-id="request-end"]');
    await settle();
    expect(end()?.textContent).toBe('');

    let disposeFirst = () => {};
    let disposeSecond = () => {};
    act(() => {
      disposeFirst = registerRequestRenderer((row) => <div data-card="first">{`First card ${row.id}`}</div>);
    });
    expect(end()?.textContent).toBe('First card request-end');
    act(() => {
      disposeSecond = registerRequestRenderer((row) => <div data-card="second">{`Second card ${row.requestKind}`}</div>);
    });
    expect(end()?.textContent).toBe('Second card permission');
    act(() => disposeSecond());
    expect(end()?.textContent).toBe('First card request-end');
    act(() => disposeFirst());
    expect(end()?.textContent).toBe('');
  });

  // P2-E1 (M2; ledger §5 row 3): the comment card's three options. `startAt` names the first row shown (none while it
  // answers null, and it is told whether the history is loaded); `actions` override the registered ones for this mount;
  // `presentation` reaches the rows' context. Without them the slot draws exactly as before.
  it('startAt, actions and presentation: the rows from startAt’s index (none while null), the overrides over the registered actions, the presentation on the context', async () => {
    const id = at('app-slot-card' as AppSessionId);
    const b = builder();
    b.turn('u1', 'The parent’s copied prompt');
    b.text('m1', 0, 'The parent’s copied answer.');
    b.end(['u1']);
    b.turn('u2', 'The thread’s own prompt');
    b.text('m2', 0, '<to-human>See [the file](src/a.ts).</to-human>');
    b.end(['u2']);
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY : name === 'session.appEvents' ? { events: [] } : { events: b.events, lastSeq: 9, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    const registered = vi.fn();
    const override = vi.fn();
    register({ openFile: registered });
    const seen: boolean[] = [];
    let index: number | null = null;
    const startAt = (rows: readonly Row[], loaded: boolean) => {
      seen.push(loaded);
      const own = rows.findIndex((row) => row.kind === 'user' && row.text === 'The thread’s own prompt');
      return index === null ? null : own;
    };
    const overrides = { openFile: override };
    const view = render(<TranscriptSlot appSessionId={id} startAt={startAt} actions={overrides} presentation="local" />);
    await settle();
    expect(useTranscriptStore.getState().entries[id]?.phase).toBe('live');
    expect(seen.at(-1)).toBe(true);
    expect(screen.queryAllByRole('region', { name: 'Your message' })).toEqual([]); // null: nothing yet

    index = 0;
    view.rerender(<TranscriptSlot appSessionId={id} startAt={(rows, loaded) => startAt(rows, loaded)} actions={overrides} presentation="local" />);
    await settle();
    expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(1);
    expect(document.body.textContent).toContain('The thread’s own prompt');
    expect(document.body.textContent).not.toContain('The parent’s copied');
    expect(document.querySelector('.owner-message-ink')).not.toBeNull(); // the local presenter
    fireEvent.click(document.querySelector<HTMLElement>('[data-chip="path"]')!);
    expect(override).toHaveBeenCalledWith('src/a.ts', undefined, id, { main: false });
    expect(registered).not.toHaveBeenCalled();

    view.rerender(<TranscriptSlot appSessionId={id} />); // inert by default: every row, the registered action
    await settle();
    expect(screen.getAllByRole('region', { name: 'Your message' })).toHaveLength(2);
    fireEvent.click(document.querySelector<HTMLElement>('[data-chip="path"]')!);
    expect(registered).toHaveBeenCalledTimes(1);
  });

  // P5 O9 (the M8 sitting's first defect): a terminal session driven through its bridge is running exactly while its
  // controls port says a main turn is open (`turn()`, the bridge's turn events and heartbeat), the one source custody
  // reads. Its disk transcript leaves a turn open that no row ends: a slash command's echo opens one the engine never
  // closes, and the bridge's interrupt marker is a meta row, so a stopped turn has no row ending it either. Such a turn
  // draws closed while the port says nothing runs, in the words its own rows give (a stop's marker: "You stopped").
  describe('a session driven through its bridge', () => {
    const id = at('app-slot-bridged' as AppSessionId);
    afterEach(() => {
      resetLaneAWatches();
      resetLaneAStore();
    });
    let plane: ((payload: unknown, machine?: string) => void) | null = null;
    function mount(events: SessionEvent[]) {
      const records = useSessions.getState().records;
      act(() => useSessions.setState({ records: new Map([[id, { directory: '/w/project', worktree: null, holder: { kind: 'terminal', pid: 4242 } } as unknown as SessionRecord]]) }));
      onTestFinished(() => useSessions.setState({ records }));
      const invoke = vi.fn((name: string) =>
        Promise.resolve(
          name === 'session.queue.list'
            ? { ok: true, value: EMPTY }
            : name === 'session.appEvents'
              ? { ok: true, value: { events: [] } }
              : name === 'session.events'
                ? { ok: true, value: { events, lastSeq: events.length, complete: true } }
                : name === 'laneA.watch'
                  ? { ok: true, value: { watch: 'w-1' } }
                  : { ok: true, value: null },
        ),
      );
      plane = null;
      const on = vi.fn((name: string, listener: (payload: unknown, machine?: string) => void) => {
        if (name === 'laneA.plane') plane = listener;
        return () => {};
      });
      window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
      render(<TranscriptSlot appSessionId={id} />);
    }
    // the pane's watch hears DX4 messages, as main's driver reshapes the bridge's stream
    const step = { turnId: 'turn-bridge-1', agentId: null, step: 0 };
    const hear = (...messages: { kind: string; body: unknown }[]) =>
      act(() => plane!({ appSessionId: bareOf(id), watch: 'w-1', messages: messages.map((m, n) => ({ project: '', machine: 'm', session: 'eng-1', sub: 'w-1', n, ...m })) }));
    const divider = () => document.querySelector('[data-kind="divider"]')?.textContent ?? null;
    const running = (on: boolean) => act(() => applyLaneAState(id, laneAState(id, { turn: { running: on, unknown: false } })));

    it('reads a stopped turn as working only while the bridge says it runs, then in its stop’s words', async () => {
      const b = builder();
      b.turn('u1', 'count slowly to 300, one line each');
      b.text('m1', 0, '1 2 3');
      b.emit('user.message', { messageUuid: uuid('u1-stop'), content: '[Request interrupted by user]', isReplay: false, isSynthetic: true, origin: 'interrupt-marker', bash: null }); // the bridge's marker: a meta row
      running(true);
      mount(b.events);
      await settle();
      expect(divider()).toMatch(/^Working/);
      running(false);
      await settle();
      expect(divider()).toMatch(/^You stopped after/);
      expect(document.body.textContent).not.toMatch(/Working/);
    });

    // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6, A2): while the session moves to its
    // successor the driver's state is the move, its turn not known (the successor's bridge has said nothing yet); an open
    // turn is not at rest then and stays open: no exit was delivered at the seam.
    it('keeps an open turn working while the session moves, its turn not known, and closes it only once the port says none runs', async () => {
      const b = builder();
      b.turn('u1', 'keep going while it charts');
      b.text('m1', 0, 'Charting.');
      running(true);
      mount(b.events);
      await settle();
      expect(divider()).toMatch(/^Working/);
      act(() => applyLaneAState(id, laneAState(id, { bridge: 'starting', moving: true, reason: 'moved to the background; connecting', ops: [], controls: {}, turn: { running: false, unknown: true } })));
      await settle();
      expect(divider(), 'the move: not at rest').toMatch(/^Working/);
      running(true); // the successor's snapshot: its turn runs
      await settle();
      expect(divider()).toMatch(/^Working/);
      running(false);
      await settle();
      expect(document.body.textContent, 'at rest once the port says none runs').not.toMatch(/Working/);
    });

    // The M8 sitting's second defect: Stop dropped the partly streamed reply. The engine writes no row for what an
    // interrupt cut, so the text stays as lane B keeps a stopped reply's: settled, in its turn, never streaming.
    it('keeps the partly streamed reply an interrupt cut, settled, after the rows while no later turn says which turn it was', async () => {
      const b = builder();
      b.turn('u1', 'count slowly to 300, one line each');
      running(true);
      mount(b.events);
      await settle();
      hear({ kind: 'snapshot', body: { streaming: [], usage: null } }, { kind: 'chunk', body: { ...step, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: '1\n\n2\n\n3' } } });
      await settle();
      expect(document.querySelector('[data-kind="assistant_text"]')?.textContent).toContain('3');
      hear({ kind: 'step-end', body: step }); // the interrupt: the step ends with nothing named
      running(false);
      await settle();
      const kept = document.querySelectorAll('[data-kind="assistant_text"]');
      expect(kept).toHaveLength(1);
      expect(kept[0].textContent).toContain('3');
      expect(kept[0].getAttribute('data-turn-id')).toBeNull(); // its turn is the latest, or a later one not read yet
      expect(document.querySelectorAll('[data-kind]')[document.querySelectorAll('[data-kind]').length - 1]).toBe(kept[0]); // last
      expect(document.body.textContent).not.toMatch(/Working/); // at rest, the turn closed
    });

    // The fix wave's review: a mount opened later, on the watch another consumer holds, is replayed the interrupt's
    // step-end after a newer prompt is on disk; the cut stays in the turn that ran at its time, not the latest one.
    it('places a cut a later mount is replayed in the turn that ran at its time, before a newer prompt', async () => {
      const b = builder();
      b.turn('u1', 'count slowly to 300, one line each');
      b.tick(10_000);
      b.turn('u2', 'something else');
      const interrupted = Date.parse(b.events[1].at) + 2_000; // the bridge's time of the cut, inside u1's turn
      running(false);
      mount([]); // the plane listener, the watch's opener
      cleanup();
      const holder = watchLaneA(id, () => {}); // another consumer holds the page's watch
      await settle();
      hear({ kind: 'snapshot', body: { streaming: [], usage: null } }, { kind: 'chunk', body: { ...step, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'one, two, three' } } }, { kind: 'step-end', body: { ...step, t: interrupted } });
      for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
      mount(b.events);
      await settle();
      const kept = [...document.querySelectorAll('[data-kind="assistant_text"]')].find((el) => el.textContent?.includes('one, two, three'));
      const users = [...document.querySelectorAll('[data-kind="user"]')];
      expect(kept?.getAttribute('data-turn-id')).toBe(users[0].getAttribute('data-turn-id'));
      expect(kept!.compareDocumentPosition(users[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // before the newer prompt
      holder();
    });

    it('never reads a slash command’s turn, which no row ends, as working while no turn runs', async () => {
      const b = builder();
      b.turn('u1', 'list the files here');
      b.text('m1', 0, 'Nothing but .git.');
      b.end(['u1']);
      b.turn('u2', '<command-name>/effort</command-name>\n<command-message>effort</command-message>\n<command-args>medium</command-args>');
      running(false);
      mount(b.events);
      await settle();
      expect(document.body.textContent).not.toMatch(/Working/);
      expect(document.querySelector('[data-kind="divider"][data-turn-id]')).toBeNull();
    });
  });
});

// P5 O9 M9: another machine's terminal session (a listed lane A row, no record) draws from its machine's plane through
// the page's watch; a subagent's own transcript there is a gap, said in its place.
describe('TranscriptSlot for another machine’s terminal session', () => {
  const REMOTE = addressOf(OTHER_MACHINE, SESSION as AppSessionId);
  const listed = () => useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, SESSION, { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
  afterEach(() => {
    resetRemoteTranscripts();
    resetLaneAWatches();
    resetLaneAStore();
    useSessions.setState({ listed: new Map() });
  });

  it('opens the page’s watch on its machine and draws the snapshot’s rows', async () => {
    listed();
    const listeners = new Map<string, (payload: unknown, machine: string) => void>();
    const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'w1' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
    const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={REMOTE} />);
    await settle();
    expect(invoke).toHaveBeenCalledWith('laneA.watch', { appSessionId: SESSION }, OTHER_MACHINE);
    const c = new Chain('c4a1f000', 'sminos');
    c.prompt('List the files.');
    c.answer('Two files.');
    const snapshot = { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-1', n: 0, body: { rows: [...c.rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshot] }, OTHER_MACHINE));
    await settle();
    await settle();
    expect(document.querySelector('[data-kind="assistant_text"]')?.textContent).toContain('Two files.');
  });

  // UX wave U3b (M3; "Routes"): a terminal session on another machine has no MAWS session id there to fork by, so its
  // answers carry Copy and the time and no Fork, whatever the registered actions hold; nor an engine status, so its mount
  // asks no running launch (landing 2, Interfaces §P) and draws no Edit above a compaction.
  it('draws no Fork from here under an answer, and asks no running launch, though the app registered both', async () => {
    listed();
    const useRunningLaunch = vi.fn(() => 'L1');
    register({ forkFrom: { useUnavailable: () => null, run: vi.fn(async () => {}) }, useRunningLaunch });
    const listeners = new Map<string, (payload: unknown, machine: string) => void>();
    const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'w1' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
    const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={REMOTE} />);
    await settle();
    const c = new Chain('c4a1f000', 'sminos');
    c.prompt('List the files.');
    c.answer('Two files.');
    const snapshot = { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-1', n: 0, body: { rows: [...c.rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshot] }, OTHER_MACHINE));
    await settle();
    await settle();
    expect(document.querySelector('[data-kind="assistant_text"] .transcript-answer-actions')?.textContent).toContain('Copy');
    expect(screen.queryByRole('button', { name: 'Fork from here' })).toBeNull();
    expect(useRunningLaunch).not.toHaveBeenCalled();
  });

  // Peers, the closing review's scalpel-1#1: a Peers answer proves the reader may list the peer, not read it, so a peer's
  // mount draws no rows the page kept of it until a snapshot was served for the reader and the session's policy now
  describe('a peer’s mount, its rows kept from an earlier reader', () => {
    const snapshotOf = (text: string) => {
      const c = new Chain('c4a1f200', 'sminos');
      c.prompt('List the files.');
      c.answer(text);
      return { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-1', n: 0, body: { rows: [...c.rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
    };
    const answer = () => document.querySelector('[data-kind="assistant_text"]')?.textContent ?? null;
    async function drawnOnceAs(member: string) {
      useSessions.setState({ member });
      listed();
      const listeners = new Map<string, (payload: unknown, machine: string) => void>();
      const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'w1' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
      const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
      window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
      const first = render(<TranscriptSlot appSessionId={REMOTE} mount="peer-read-only" />);
      await settle();
      act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshotOf('Two files.')] }, OTHER_MACHINE));
      await settle();
      await settle();
      expect(answer()).toContain('Two files.');
      first.unmount();
      await settle();
      return listeners;
    }
    afterEach(() => {
      useSessions.setState({ member: null });
      resetServedFor();
    });

    it('draws none of them for another member until a snapshot is served for that member', async () => {
      const listeners = await drawnOnceAs('m1');
      act(() => useSessions.setState({ member: 'm2' }));
      listed();
      render(<TranscriptSlot appSessionId={REMOTE} mount="peer-read-only" />);
      await settle();
      expect(answer()).toBeNull();
      act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshotOf('Three files.')] }, OTHER_MACHINE));
      await settle();
      await settle();
      expect(answer()).toContain('Three files.');
    });

    it('draws none of them once the session’s policy moved, and draws them at once for the same reader and policy', async () => {
      await drawnOnceAs('m1');
      render(<TranscriptSlot appSessionId={REMOTE} mount="peer-read-only" />);
      await settle();
      expect(answer()).toContain('Two files.'); // the same reader, the same policy: what was served stays drawn
      cleanup();
      await settle();
      act(() => useSessions.setState((s) => ({ listed: new Map([[REMOTE, { ...s.listed.get(REMOTE)!, policyRev: 7 }]]) })));
      render(<TranscriptSlot appSessionId={REMOTE} mount="peer-read-only" />);
      await settle();
      expect(answer()).toBeNull();
    });

    // Peers round 2: a holder that is no view (a grant's hold, the Agents task feed) opened the transcript and took its
    // snapshot for the reader now; the peer's mount joins it, with no snapshot of its own to come
    it('draws at once a snapshot another holder took for the reader and policy now', async () => {
      useSessions.setState({ member: 'm1' });
      listed();
      const listeners = new Map<string, (payload: unknown, machine: string) => void>();
      const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'w1' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
      const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
      window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
      const release = holdRemoteTranscript(REMOTE, remoteTranscriptOf(REMOTE));
      try {
        await settle();
        act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshotOf('Two files.')] }, OTHER_MACHINE));
        await settle();
        render(<TranscriptSlot appSessionId={REMOTE} mount="peer-read-only" />);
        await settle();
        await settle();
        expect(answer()).toContain('Two files.');
      } finally {
        cleanup();
        release();
      }
    });
  });

  // Fix wave 2: an underfilled pane cannot scroll to ask again, so an older page the link could not carry says why at
  // the top with a Retry, and the pane does not ask again by itself meanwhile.
  it('offers Retry with the reason for an older page the link could not carry, and asks it again on a click', async () => {
    listed();
    const listeners = new Map<string, (payload: unknown, machine: string) => void>();
    let reads = 0;
    const invoke = vi.fn((name: string, input?: { kind?: string }) => {
      if (name === 'laneA.watch') return Promise.resolve({ ok: true, value: { watch: 'w1' } });
      if (name === 'laneA.read' && input?.kind === 'rows') return Promise.resolve({ ok: true, value: ++reads === 1 ? { ok: false, code: 'failed', message: 'mini isn’t reachable' } : { ok: true, result: { requested: true } } });
      return Promise.resolve({ ok: false, error: { code: 'internal', message: 'unexpected' } });
    });
    const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={REMOTE} />);
    await settle();
    const c = new Chain('c4a1f100', 'sminos');
    c.prompt('Newer words.');
    const snapshot = { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-1', n: 0, body: { rows: [...c.rows].reverse(), more: true, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshot] }, OTHER_MACHINE));
    for (let i = 0; i < 10 && screen.queryByRole('button', { name: 'Retry' }) === null; i++) await settle();
    expect(screen.getByTestId('older-failed').textContent).toContain('mini isn’t reachable');
    for (let i = 0; i < 5; i++) await settle();
    expect(reads).toBe(1); // no spin while the link is down
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    for (let i = 0; i < 5 && reads < 2; i++) await settle();
    expect(reads).toBe(2);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  // 2026-11-06 (the remote drill-in): a subagent's own transcript there is drawn from its machine's plane, a watch naming
  // the agent, where its endpoint lists `rl2.agent-scope`; where it lists its capabilities without it, the gap says so
  const roster = (capabilities: string[]) => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-06T00:00:00Z', generation: 1, carrier: 'relay', capabilities }]);
  it('says a subagent’s own transcript there isn’t carried by an endpoint that can’t, naming the machine to update', () => {
    listed();
    roster(['rl2.feeds']);
    onTestFinished(() => useMachines.getState().applyRoster([]));
    render(<TranscriptSlot appSessionId={REMOTE} agentId={'a1' as AgentId} />);
    expect(screen.getByTestId('remote-subagent-gap').textContent).toBe('mini can’t send a subagent’s own transcript to this Mac yet; update MAWS on mini');
  });

  it('draws a subagent’s own transcript there through a watch naming the agent, where its endpoint carries it', async () => {
    listed();
    roster(['rl2.feeds', 'rl2.agent-scope']);
    onTestFinished(() => useMachines.getState().applyRoster([]));
    const listeners = new Map<string, (payload: unknown, machine: string) => void>();
    const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'wa' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
    const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={REMOTE} agentId={'a1' as AgentId} />);
    for (let i = 0; i < 10 && invoke.mock.calls.length === 0; i++) await settle();
    expect(invoke).toHaveBeenCalledWith('laneA.watch', { appSessionId: SESSION, agentId: 'a1' }, OTHER_MACHINE);
    await settle();
    expect(screen.getByTestId('subagent-rows-status').textContent).toBe('Reading from mini…');
    // the word cut (Acceptance 5; task 2 fix round 1): the app's quiet spinner beside the words, the words its name
    expect(screen.getByTestId('subagent-rows-status').contains(await screen.findByRole('progressbar', { name: 'Reading from mini…' }))).toBe(true);
    const c = new Chain('c4a1f200', 'sminos');
    c.prompt('Survey the checkout.');
    c.answer('One file.');
    const snapshot = { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-a', n: 0, body: { rows: [...c.rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'wa', messages: [snapshot] }, OTHER_MACHINE));
    for (let i = 0; i < 10 && document.querySelector('[data-kind="assistant_text"]') === null; i++) await settle();
    expect(document.querySelector('[data-kind="assistant_text"]')?.textContent).toContain('One file.');
    expect(screen.queryByTestId('subagent-rows-status')).toBeNull();
  });

  // What the machine gives of an agent is what is drawn; where it gives nothing, words: its pause before anything came
  // (the link down, or a subscription it ended, which main asks again), and a snapshot holding no rows.
  it('says why a subagent’s own transcript there shows nothing: the machine’s pause, then a snapshot with no rows', async () => {
    listed();
    roster(['rl2.agent-scope']);
    onTestFinished(() => useMachines.getState().applyRoster([]));
    const listeners = new Map<string, (payload: unknown, machine: string) => void>();
    const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'wa' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
    const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
    window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={REMOTE} agentId={'a1' as AgentId} />);
    for (let i = 0; i < 10 && invoke.mock.calls.length === 0; i++) await settle();
    await settle();
    const status = () => screen.getByTestId('subagent-rows-status').textContent;
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'wa', paused: 'offline' }, OTHER_MACHINE));
    expect(status()).toBe('mini isn’t reachable'); // the word cut (C133): three states in a person's words
    expect(screen.queryByRole('progressbar')).toBeNull(); // nothing under way
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'wa', paused: 'unavailable' }, OTHER_MACHINE));
    expect(status()).toBe('Reading from mini…'); // asked again: a read under way
    expect(await screen.findByRole('progressbar', { name: 'Reading from mini…' })).toBeTruthy(); // with the quiet spinner (Acceptance 5)
    const empty = { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-a', n: 0, body: { rows: [], more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
    act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'wa', messages: [empty] }, OTHER_MACHINE));
    await settle();
    expect(status()).toBe('Nothing from this agent yet');
  });

  // The desk track's note (their 578): sminos serves an agent it doesn't know as an empty stream, so where the agent's
  // snapshot came holding nothing and the session's own transcript is live here with a tree that doesn't name it, the
  // drill-in says what is loaded rather than wait on it. It claims no more: a main transcript reconnecting keeps a stale
  // tree, and an agent whose own snapshot hasn't come is still being read.
  describe('a subagent the session’s tree here doesn’t name', () => {
    const snapshot = (subagents: unknown[]) => ({ project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up', n: 0, body: { rows: [], more: false, subagents, presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } });
    const meta = { agentId: 'a1', meta: { agentType: 'Explore', description: 'Find the config files' }, status: 'running', evidence: 'bridge' };
    // The session's own pane and the drill-ins of a1 (in the tree) and a9 (not), each watch's plane messages sent to all.
    const scene = async () => {
      listed();
      roster(['rl2.agent-scope']);
      onTestFinished(() => useMachines.getState().applyRoster([]));
      const planes: Array<(payload: unknown, machine: string) => void> = []; // every watch's: the page's three
      const invoke = vi.fn((name: string, input: { agentId?: string }) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: input.agentId === undefined ? 'w1' : `w-${input.agentId}` } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
      const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (name === 'laneA.plane' && planes.push(listener), () => {}));
      window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
      render(
        <>
          <TranscriptSlot appSessionId={REMOTE} />
          <TranscriptSlot appSessionId={REMOTE} agentId={'a1' as AgentId} />
          <TranscriptSlot appSessionId={REMOTE} agentId={'a9' as AgentId} />
        </>,
      );
      for (let i = 0; i < 10 && invoke.mock.calls.filter(([name]) => name === 'laneA.watch').length < 3; i++) await settle();
      await settle();
      const plane = (payload: Record<string, unknown>) => act(() => planes.forEach((listener) => listener({ appSessionId: SESSION, ...payload }, OTHER_MACHINE)));
      const statuses = () => screen.getAllByTestId('subagent-rows-status').map((p) => p.textContent);
      return { plane, statuses };
    };

    it('says nothing came where the agent’s snapshot came empty, whether or not the live tree here names it', async () => {
      const { plane, statuses } = await scene();
      plane({ watch: 'w1', messages: [snapshot([meta])] });
      for (const agent of ['a1', 'a9']) plane({ watch: `w-${agent}`, messages: [snapshot([])] });
      await settle();
      await settle();
      expect(statuses()).toEqual(['Nothing from this agent yet', 'Nothing from this agent yet']);
    });

    it('claims no absence while the session’s own transcript reconnects: its tree is stale until the fresh snapshot', async () => {
      const { plane, statuses } = await scene();
      plane({ watch: 'w1', messages: [snapshot([meta])] });
      for (const agent of ['a1', 'a9']) plane({ watch: `w-${agent}`, messages: [snapshot([])] });
      await settle();
      plane({ watch: 'w1', reset: true });
      await settle();
      await settle();
      expect(statuses()).toEqual(['Nothing from this agent yet', 'Nothing from this agent yet']);
    });

    it('reads an agent whose own snapshot hasn’t come as still being read, though the tree here doesn’t name it', async () => {
      const { plane, statuses } = await scene();
      plane({ watch: 'w1', messages: [snapshot([meta])] });
      plane({ watch: 'w-a1', messages: [snapshot([])] });
      await settle();
      await settle();
      expect(statuses()).toEqual(['Nothing from this agent yet', 'Reading from mini…']);
    });
  });
});

// Board 525: a prompt in a session another member owns is named by its author as the reader names them, lane A and lane
// B alike: its owners, since no prompt carries its author, but a prompt this app sent, which is the reader's own.
describe('who wrote a prompt there', () => {
  const ANA = { id: 'member-ana', email: 'ana@example.test', name: 'Ana' };
  const owners = (mine: boolean) => ({ owners: [mine ? 'member-me' : ANA.id], mine });
  const people = { members: new Map([[ANA.id, ANA]]), member: 'member-me' };
  afterEach(() => {
    resetReader();
    resetRemoteTranscripts();
    resetLaneAWatches();
    resetLaneAStore();
    useSessions.setState({ listed: new Map(), records: new Map(), members: new Map(), member: null });
  });
  const named = () => screen.getAllByRole('region').filter((r) => r.classList.contains('transcript-user')).map((r) => [r.getAttribute('aria-label'), r.querySelector('.transcript-user-author')?.textContent ?? null]);

  it('lane B: names another member’s prompts by their owner, a prompt this app sent as “Your message”', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-b' as AppSessionId);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-b', owners(false)), appId: REMOTE }]]), ...people });
    const b = builder();
    b.turn('u1', 'Rename the module');
    b.text('m1', 0, 'Renamed.');
    b.end(['u1']);
    b.turn('u2', 'And its tests');
    b.text('m2', 0, 'Done.');
    b.end(['u2']);
    noteOwnPrompt(REMOTE, uuid('u2'));
    const answers: Record<string, unknown> = { 'session.events': { events: b.events, lastSeq: b.events.length, complete: true }, 'session.appEvents': { events: [] }, 'session.queue.list': { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [] } };
    const invoke = vi.fn((name: string) => Promise.resolve(name in answers ? { ok: true, value: answers[name] } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    render(<TranscriptSlot appSessionId={REMOTE} />);
    await settle();
    await settle();
    expect(named()).toEqual([["Ana's message", 'Ana'], ['Your message', null]]);
  });

  it('lane A: names another member’s terminal prompts by their owner; the member’s own session’s read “Your message”', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, SESSION as AppSessionId);
    const show = async (mine: boolean) => {
      useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, SESSION, { lane: 'A', availability: 'foreign_held', ...owners(mine) }), appId: REMOTE }]]), ...people });
      const listeners = new Map<string, (payload: unknown, machine: string) => void>();
      const invoke = vi.fn((name: string) => Promise.resolve(name === 'laneA.watch' ? { ok: true, value: { watch: 'w1' } } : { ok: false, error: { code: 'internal', message: 'unexpected' } }));
      const on = vi.fn((name: string, listener: (payload: unknown, machine: string) => void) => (listeners.set(name, listener), () => {}));
      window.maws = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
      const view = render(<TranscriptSlot appSessionId={REMOTE} />);
      await settle();
      const c = new Chain(mine ? 'c4a1f300' : 'c4a1f200', 'sminos');
      c.prompt('List the files.');
      c.answer('Two files.');
      const snapshot = { project: 'p', machine: OTHER_MACHINE, session: SESSION, kind: 'snapshot', sub: 'up-1', n: 0, body: { rows: [...c.rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true }, streaming: [] } };
      act(() => listeners.get('laneA.plane')!({ appSessionId: SESSION, watch: 'w1', messages: [snapshot] }, OTHER_MACHINE));
      await settle();
      await settle();
      const seen = named();
      view.unmount();
      resetRemoteTranscripts();
      resetLaneAWatches();
      return seen;
    };
    expect(await show(false)).toEqual([["Ana's message", 'Ana']]);
    expect(await show(true)).toEqual([['Your message', null]]);
  });
});


// UX wave U2b (M2; card 4, "This app's switch"): the lane the to-human view follows, from one of three sources: the
// session's owner channel when it answers; for a session on another machine, whose channel cannot be read over the
// machine link, this app's own switch (`mods.toHuman.enabled`); else off.
describe('the lane of the to-human view', () => {
  const lane = { on: true, override: 'inherit', applied: 'maws-contract', pending: null, mismatch: null } as const;
  const channel = (on: boolean) => ({ appSessionId: 'x' as AppSessionId, lane: { ...lane, on }, marks: [] });
  it.each([
    ['the channel answers on', channel(true), false, false, true],
    ['the channel answers off, whatever the app’s switch', channel(false), true, true, false],
    ['another machine, the app’s switch on', null, true, true, true],
    ['another machine, the app’s switch off', null, true, false, false],
    ['this machine, the channel not answered', null, false, true, false],
  ] as const)('%s', (_name, owner, elsewhere, appSwitch, on) => {
    expect(viewLaneOf(owner, elsewhere, appSwitch)).toBe(on);
  });

  afterEach(() => {
    resetOwnerChannelStore();
    useSettings.setState({ state: null });
    useSessions.setState({ listed: new Map() });
  });
  const turn = () => {
    const b = builder();
    b.turn('u1', 'Count the lines');
    b.text('m1', 0, '<message>Two lines.</message>');
    b.end(['u1']);
    return b.events;
  };
  const answering = (answers: Record<string, unknown>) => {
    const invoke = vi.fn((name: string) => Promise.resolve(name in answers ? { ok: true, value: answers[name] } : { ok: false, error: { code: 'unavailable', message: 'not yet' } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
  };
  const base = { 'session.appEvents': { events: [] }, 'session.queue.list': { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [] } };
  const settings = (enabled: boolean) => useSettings.setState({ state: { settings: { mods: { toHuman: { enabled } } } } as never });

  it('a session on another machine, whose channel is refused, follows this app’s switch', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-lane' as AppSessionId);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'app-lane'), appId: REMOTE }]]) });
    answering({ ...base, 'session.events': { events: turn(), lastSeq: 3, complete: true } });
    settings(true);
    render(<TranscriptSlot appSessionId={REMOTE} />);
    await settle();
    await settle();
    expect(useTranscriptStore.getState().entries[REMOTE]?.state.ui.ownerLane).toBe(true);
    act(() => settings(false));
    await settle();
    expect(useTranscriptStore.getState().entries[REMOTE]?.state.ui.ownerLane).toBe(false);
  });

  it('a session on this machine follows its channel, and is off while the channel has not answered', async () => {
    const LOCAL = at('app-lane-here' as AppSessionId);
    answering({ ...base, 'session.events': { events: turn(), lastSeq: 3, complete: true } });
    settings(true);
    render(<TranscriptSlot appSessionId={LOCAL} />);
    await settle();
    expect(useTranscriptStore.getState().entries[LOCAL]?.phase).toBe('live');
    expect(useTranscriptStore.getState().entries[LOCAL]!.state.ui.ownerLane ?? false).toBe(false); // the app's switch is not this session's lane
    act(() => useOwnerChannelStore.setState({ bySession: new Map([[LOCAL, { ...channel(true), appSessionId: LOCAL }]]) }));
    await settle();
    expect(useTranscriptStore.getState().entries[LOCAL]?.state.ui.ownerLane).toBe(true);
  });
});

// Peers round 2 (the closing review's scalpel-1#1, its fix check): another machine's session MAWS runs there draws from
// its record main read for the reader; a peer's mount of it draws the rows the page kept only for the reader and policy
// that record was read for
describe('a peer’s mount of another machine’s session MAWS runs there', () => {
  const REMOTE_B = addressOf(OTHER_MACHINE, 'app-b-peer' as AppSessionId);
  const EMPTY_QUEUE = { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [] };
  const answer = () => document.querySelector('[data-kind="assistant_text"]')?.textContent ?? null;
  let off = () => {};
  afterEach(() => {
    off();
    resetServedFor();
    useSessions.setState({ member: null, listed: new Map(), records: new Map() });
  });

  it('draws none of them for another member until main reads its record for that member', async () => {
    const b = builder();
    b.turn('u1', 'Open the file');
    b.text('m1', 0, 'Opened it.');
    b.end(['u1']);
    const events = b.events;
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY_QUEUE : name === 'session.appEvents' ? { events: [] } : { events, lastSeq: 3, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    useSessions.setState({ member: 'm1', listed: new Map([[REMOTE_B, { ...remoteRow(OTHER_MACHINE, 'app-b-peer', { lane: 'B', mine: false }), appId: REMOTE_B }]]) });
    off = connectReaderGrades(() => {});
    act(() => useSessions.setState({ records: new Map([[REMOTE_B, record(REMOTE_B)]]) }));
    render(<TranscriptSlot appSessionId={REMOTE_B} mount="peer-read-only" />);
    await settle();
    await settle();
    expect(answer()).toContain('Opened it.');
    cleanup();
    await settle();
    act(() => useSessions.setState({ member: 'm2' }));
    render(<TranscriptSlot appSessionId={REMOTE_B} mount="peer-read-only" />);
    await settle();
    expect(answer()).toBeNull();
    act(() => useSessions.setState({ records: new Map([[REMOTE_B, record(REMOTE_B, { title: { text: 'read again', source: 'user' } })]]) }));
    await settle();
    await settle();
    expect(answer()).toContain('Opened it.');
  });

  it('keeps drawing for the same member when only the session’s policy moves, since nothing rereads its record then', async () => {
    const b = builder();
    b.turn('u1', 'Open the file');
    b.text('m1', 0, 'Opened it.');
    b.end(['u1']);
    const events = b.events;
    const invoke = vi.fn((name: string) => Promise.resolve({ ok: true, value: name === 'session.queue.list' ? EMPTY_QUEUE : name === 'session.appEvents' ? { events: [] } : { events, lastSeq: 3, complete: true } }));
    window.maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    useSessions.setState({ member: 'm1', listed: new Map([[REMOTE_B, { ...remoteRow(OTHER_MACHINE, 'app-b-peer', { lane: 'B', mine: false }), appId: REMOTE_B }]]) });
    off = connectReaderGrades(() => {});
    act(() => useSessions.setState({ records: new Map([[REMOTE_B, record(REMOTE_B)]]) }));
    render(<TranscriptSlot appSessionId={REMOTE_B} mount="peer-read-only" />);
    await settle();
    await settle();
    expect(answer()).toContain('Opened it.');
    act(() => useSessions.setState((s) => ({ listed: new Map([[REMOTE_B, { ...s.listed.get(REMOTE_B)!, policyRev: 7 }]]) })));
    await settle();
    expect(answer()).toContain('Opened it.');
  });
});
