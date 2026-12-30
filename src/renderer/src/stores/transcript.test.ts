import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, EventId, TaskId, ToolUseId } from '@shared/graph/ids';
import { mirrorRows } from '../owner/view/mirror';
import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { cellId, rowId, turnId } from '../transcript/model/keys';
import type { Row } from '../transcript/model/rows';
import { api, BASH_RESULT, builder, request, tool, uuid } from '../transcript/model/test-events';
import type { OlderPagesState, TranscriptSource } from '../transcript/source/types';
import { synthesise } from '../../../../test/support/synth-transcript';
import { turnDerivations } from '../transcript/model/derive';
import { createTranscriptStore, DETACHED_KEPT, liveBuffer } from './transcript';
import { runOfOneId } from '../transcript/model/groups';

// A source whose snapshot is fixed and whose batches the test pushes.
function pushSource(snapshot: SessionEvent[] = []) {
  let listener: ((events: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = {
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(snapshot),
  };
  return { source, push: (events: SessionEvent[]) => listener?.(events), get subscribed() { return listener !== null; } };
}

const KEY = 's1';
const kinds = (rows: Row[]) => rows.map((row) => row.kind);

// Two closed turns: the first with two Bash calls (one group) and an answer, the second with one answer.
function twoTurns() {
  const b = builder();
  b.turn('u1');
  b.toolUse('t1', 'Bash', { command: 'ls' }, 'm1', 0);
  b.result('t1', 'a', { structured: BASH_RESULT('a') });
  b.toolUse('t2', 'Bash', { command: 'pwd' }, 'm1', 1);
  b.result('t2', 'b', { structured: BASH_RESULT('b') });
  b.text('m2', 0, 'First answer');
  b.end(['u1']);
  b.turn('u2');
  b.text('m3', 0, 'Second answer\n\nLast line');
  b.end(['u2']);
  return b;
}

describe('transcript store', () => {
  it('hydrates a key from its source and applies live batches after the snapshot', async () => {
    const b = twoTurns();
    const store = createTranscriptStore();
    const { source, push } = pushSource(b.events.slice(0, 8));
    await store.getState().attach(KEY, source);
    expect(store.getState().entries[KEY].phase).toBe('live');
    push(b.events.slice(6)); // overlaps the snapshot's tail: deduplicated by id
    const rows = store.getState().rows(KEY);
    expect(rows.filter((row) => row.kind === 'user').map((row) => row.id)).toEqual([rowId.user(uuid('u1')), rowId.user(uuid('u2'))]);
    expect(store.getState().lastAssistantLine(KEY)).toBe('Last line');
  });

  it('attaching the same source to its key again while it hydrates keeps the attachment and its buffered batches', async () => {
    const b = twoTurns();
    const store = createTranscriptStore();
    const fake = pushSource([]);
    const first = store.getState().attach(KEY, fake.source);
    fake.push(b.events); // released before the snapshot resolved (the harness seeks history at load): buffered
    const second = store.getState().attach(KEY, fake.source); // the view mounting over the same source
    await Promise.all([first, second]);
    expect(fake.subscribed).toBe(true);
    expect(store.getState().rows(KEY).filter((row) => row.kind === 'user')).toHaveLength(2);
  });

  // UX wave U5a (Decision Log 52): a selector over `attached` (the refusal dialog's) hears the last holder go
  it('the last detach tells the store’s subscribers that the key is no longer attached; an earlier one tells nothing', async () => {
    const store = createTranscriptStore();
    const fake = pushSource(twoTurns().events);
    await store.getState().attach(KEY, fake.source);
    await store.getState().attach(KEY, fake.source); // a second holder of the same source
    const heard: boolean[] = [];
    const off = store.subscribe((state) => heard.push(state.attached(KEY)));
    store.getState().detach(KEY);
    expect(heard).toEqual([]);
    store.getState().detach(KEY);
    expect(heard).toEqual([false]);
    off();
  });

  it('toggles a turn, a group and a cell, and later batches still apply (the lineage is kept)', async () => {
    const b = twoTurns();
    const store = createTranscriptStore();
    const fake = pushSource(b.events.slice(0, 10)); // the first turn, closed
    await store.getState().attach(KEY, fake.source);
    const first = turnId.ofMessage(uuid('u1'));
    expect(kinds(store.getState().rows(KEY))).not.toContain('group'); // a closed turn is collapsed
    store.getState().toggleTurn(KEY, first);
    const group = store.getState().rows(KEY).find((row) => row.kind === 'group')!;
    expect(group).toBeDefined();
    store.getState().toggleGroup(KEY, group.id);
    store.getState().toggleCell(KEY, cellId.tool(tool('t1')));
    const expanded = store.getState().rows(KEY).find((row) => row.kind === 'group');
    expect(expanded?.kind === 'group' && expanded.expanded).toBe(true);
    expect(expanded?.kind === 'group' && expanded.cells[0].expanded).toBe(true);
    fake.push(b.events.slice(10));
    expect(store.getState().rows(KEY).filter((row) => row.kind === 'user')).toHaveLength(2);
    store.getState().toggleTurn(KEY, first);
    expect(kinds(store.getState().rows(KEY))).not.toContain('group');
  });

  // Whole-branch review: one click re-derived all 500 turns (22 to 24 ms). A toggle names its turn, and only that turn
  // re-derives; every other turn's rows keep their references in the flat list.
  it('a toggle re-derives only the turn it names: turn, group and cell toggles on turn 7 of fifty', async () => {
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(synthesise({ turns: 50, seed: 1 })).source);
    const state = () => store.getState().entries[KEY].state;
    const seventh = state().order[6];
    const others = (rows: Row[]) => rows.filter((row) => row.turnId !== seventh);
    const step = (act: () => void) => {
      const before = store.getState().rows(KEY);
      const derivations = turnDerivations.count;
      act();
      const after = store.getState().rows(KEY);
      expect(turnDerivations.count - derivations).toBe(1);
      const kept = others(before);
      expect(others(after)).toHaveLength(kept.length);
      others(after).forEach((row, i) => expect(row).toBe(kept[i]));
      return after;
    };
    const rows = step(() => store.getState().toggleTurn(KEY, seventh));
    const group = rows.find((row): row is Extract<Row, { kind: 'group' }> => row.kind === 'group' && row.turnId === seventh)!;
    expect(group).toBeDefined();
    step(() => store.getState().toggleGroup(KEY, group.id));
    step(() => store.getState().toggleCell(KEY, group.cells[0].id));
    step(() => store.getState().toggleTurn(KEY, seventh));
  });

  it('keeps a finishing turn expanded when the reader is not following, and collapses it when following', async () => {
    for (const following of [true, false]) {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'ls' }, 'm1', 0);
      b.result('t1', 'a', { structured: BASH_RESULT('a') });
      const store = createTranscriptStore();
      const fake = pushSource(b.events);
      await store.getState().attach(KEY, fake.source);
      expect(kinds(store.getState().rows(KEY))).toContain('group'); // an open turn is expanded; its active group never unwraps
      store.getState().setFollowing(KEY, following);
      b.text('m2', 0, 'Done');
      b.end(['u1']);
      fake.push(b.events.slice(-2));
      expect(kinds(store.getState().rows(KEY)).includes('cell'), `following: ${following}`).toBe(!following); // the completed single-cell group unwrapped
    }
  });

  // UX wave U3 (O-12): a message from another session folds with its turn now, so a jump to it opens that turn
  it('jumpTo a message line inside a folded turn opens the turn and lands on the line', async () => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
    const message = b.emit('peer.message', { messageUuid: uuid('p1'), from: 'uds:/tmp/socks/9.sock', fromSession: null, fromName: 'docs', fromMode: null, fromPlugin: null, hopChain: [], text: 'the index is stale', midTurn: false, lineage: 'peer', replyable: true });
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a', { structured: BASH_RESULT('a') });
    b.end([], { origin: 'peer' });
    b.turn('u2');
    b.text('m2', 0, 'Done');
    b.end(['u2']);
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(b.events).source);
    const target = rowId.agentMessage(message.id);
    expect(store.getState().rows(KEY).some((row) => row.id === target)).toBe(false);
    store.getState().jumpTo(KEY, target);
    expect(store.getState().rows(KEY).some((row) => row.id === target)).toBe(true);
    expect(store.getState().entries[KEY].jump).toMatchObject({ rowId: target });
    expect(store.getState().entries[KEY].state.ui.revealed).toBe(target); // UX wave U3 (M5): the jump's target is revealed
  });

  // UX wave U3 (the U3a document, M5; Interfaces F): a mod may draw a fold MAWS cannot open, so the target of the tab's
  // last jump asks no site and MAWS draws it; each jump replaces it, and only the turns of the old and the new target
  // derive again
  it('every jump path records its target as the tab’s revealed row, and the next jump replaces it', async () => {
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(twoTurns().events).source);
    const ui = () => store.getState().entries[KEY].state.ui;
    const [first, second] = [turnId.ofMessage(uuid('u1')), turnId.ofMessage(uuid('u2'))];
    expect(ui().revealed).toBeUndefined();
    const stamps = () => [ui().stamps.get(first) ?? 0, ui().stamps.get(second) ?? 0];

    const cell = cellId.tool(tool('t2'));
    store.getState().jumpTo(KEY, cell); // the cell jump: a cell in a group of the first turn
    expect(ui().revealed).toBe(cell);
    const afterCell = stamps();

    expect(store.getState().jumpToMessage(KEY, { messageUuid: uuid('m3-u0'), blockIndex: 0 })).toBe(true); // the second turn's answer
    expect(ui().revealed).toBe(rowId.text(api('m3'), 0));
    expect(stamps()).toEqual([afterCell[0] + 1, afterCell[1] + 1]); // the old target's turn and the new one's
    const global = ui().global;

    const user = rowId.user(uuid('u2'));
    store.getState().jumpTo(KEY, user);
    expect(ui().revealed).toBe(user);
    expect(stamps()).toEqual([afterCell[0] + 1, afterCell[1] + 2]); // both targets in the second turn: it alone derives again, once
    expect(ui().global).toBe(global);

    store.getState().expandAll(KEY); // any other change of the reader's keeps it
    expect(ui().revealed).toBe(user);
  });

  it('jumpTo with the owning turn named locates the cell in that turn alone, and falls back when the hint misses', async () => {
    for (const hint of [turnId.ofMessage(uuid('u1')), turnId.ofMessage(uuid('u2'))]) {
      const store = createTranscriptStore();
      await store.getState().attach(KEY, pushSource(twoTurns().events).source);
      const target = cellId.tool(tool('t1'));
      store.getState().jumpTo(KEY, target, { turnId: hint });
      const { rows, jump } = store.getState().entries[KEY];
      const group = rows.find((row) => row.kind === 'group');
      expect(group?.kind === 'group' && group.expanded && group.cells.some((cell) => cell.id === target), `hint ${hint}`).toBe(true);
      expect(jump).toMatchObject({ rowId: group!.id, focus: target });
    }
  });

  it('expandAll with cells also opens every cell, standalone or in a group', async () => {
    const b = twoTurns();
    b.turn('u3');
    b.toolUse('t9', 'Bash', { command: 'date' }, 'm9', 0);
    b.result('t9', 'now', { structured: BASH_RESULT('now') });
    b.end(['u3']);
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(b.events).source);
    store.getState().expandAll(KEY, { cells: true });
    const cells = store.getState().rows(KEY).flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));
    expect(cells.map((cell) => [cell.id, cell.expanded])).toEqual([
      [cellId.tool(tool('t1')), true],
      [cellId.tool(tool('t2')), true],
      [cellId.tool(tool('t9')), true],
    ]);
  });

  it('exposes the live buffer of a streaming block without re-deriving rows on later deltas', async () => {
    const b = builder();
    b.turn('u1');
    const delta = (text: string) =>
      b.emit('assistant.block.delta', { apiMessageId: api('m1'), blockIndex: 0, blockType: 'text', textDelta: text, thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
    delta('Hel');
    const store = createTranscriptStore();
    const fake = pushSource(b.events);
    await store.getState().attach(KEY, fake.source);
    const rows = store.getState().rows(KEY);
    const text = rows.find((row) => row.kind === 'assistant_text')!;
    expect(text.id).toBe(rowId.text(api('m1'), 0));
    fake.push([delta('lo')]);
    expect(store.getState().rows(KEY)).toBe(rows);
    expect(liveBuffer(store.getState().entries[KEY], text)).toBe('Hello');
    expect(store.getState().lastAssistantLine(KEY)).toBe('Hello');
    expect(store.getState().entries[KEY].working).toBe(true);
  });

  it('a snapshot that fails leaves the key failed and unsubscribed, and a later attach hydrates it', async () => {
    const b = twoTurns();
    const store = createTranscriptStore();
    let listener: ((events: SessionEvent[]) => void) | null = null;
    const failing: TranscriptSource = {
      subscribe(l) {
        listener = l;
        return () => (listener = null);
      },
      snapshot: () => Promise.reject(new Error('session.events failed')),
    };
    const attached = store.getState().attach(KEY, failing);
    const push = listener as ((events: SessionEvent[]) => void) | null;
    push?.(b.events.slice(0, 2)); // buffered while hydrating
    await attached;
    const failed = store.getState().entries[KEY];
    expect(failed.phase).toBe('failed');
    expect(failed.error).toContain('session.events failed');
    expect(listener).toBeNull(); // nothing buffers forever
    expect(store.getState().rows(KEY).filter((row) => row.kind === 'user')).toHaveLength(0);

    await store.getState().attach(KEY, pushSource(b.events).source);
    expect(store.getState().entries[KEY]).toMatchObject({ phase: 'live', error: null });
    expect(store.getState().rows(KEY).filter((row) => row.kind === 'user')).toHaveLength(2);
  });

  // Whole-branch review: a key started over keeps showing its old rows for the whole snapshot round trip (a tab switch
  // back is not an empty transcript), installs the new history once it has applied, and keeps the old rows if the
  // snapshot fails.
  it('a restarted key keeps its old rows until the fresh snapshot has applied, and keeps them if it fails', async () => {
    const store = createTranscriptStore();
    const first = twoTurns().events;
    await store.getState().attach(KEY, pushSource(first).source);
    store.getState().detach(KEY);
    const old = store.getState().rows(KEY);
    expect(old.length).toBeGreaterThan(0);

    const renamed = first.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }));
    let resolve: (events: SessionEvent[]) => void = () => {};
    let listener: ((events: SessionEvent[]) => void) | null = null;
    const deferred: TranscriptSource = {
      subscribe(l) {
        listener = l;
        return () => (listener = null);
      },
      snapshot: () => new Promise((r) => (resolve = r)),
    };
    const attached = store.getState().attach(KEY, deferred);
    expect(store.getState().rows(KEY)).toBe(old);
    expect(store.getState().entries[KEY].phase).toBe('hydrating');
    const later = builder('2026-09-28T12:00:00.000Z');
    later.turn('u9');
    later.text('m9', 0, 'Arrived while hydrating');
    later.end(['u9']);
    const push = listener as ((events: SessionEvent[]) => void) | null;
    push?.(later.events.map((event) => ({ ...event, id: `late:${event.id}` as EventId }))); // buffered
    expect(store.getState().rows(KEY)).toBe(old);
    resolve(renamed);
    await attached;
    const entry = store.getState().entries[KEY];
    expect(entry.phase).toBe('live');
    expect([...entry.state.seen]).toEqual([...renamed.map((event) => event.id), ...later.events.map((event) => `late:${event.id}`)]);
    expect(entry.state.order).toHaveLength(3);
    expect(store.getState().rows(KEY)).not.toBe(old);
    store.getState().detach(KEY);

    const shown = store.getState().rows(KEY);
    const failing: TranscriptSource = { subscribe: () => () => {}, snapshot: () => Promise.reject(new Error('session.events failed')) };
    await store.getState().attach(KEY, failing);
    expect(store.getState().entries[KEY]).toMatchObject({ phase: 'failed' });
    expect(store.getState().rows(KEY)).toBe(shown);
  });

  // Whole-branch review round 3: C5 remounting a kept session to show an attention item's row asks for the jump during
  // the staged restart; it must land once the fresh state is installed, not be dropped with the old state.
  it('a jump requested during a staged restart lands on the installed state', async () => {
    const store = createTranscriptStore();
    const events = twoTurns().events;
    await store.getState().attach(KEY, pushSource(events).source);
    store.getState().detach(KEY);
    let resolve: (events: SessionEvent[]) => void = () => {};
    const deferred: TranscriptSource = { subscribe: () => () => {}, snapshot: () => new Promise((r) => (resolve = r)) };
    const attached = store.getState().attach(KEY, deferred);
    const target = cellId.tool(tool('t2'));
    store.getState().jumpTo(KEY, target);
    expect(store.getState().entries[KEY].jump).toMatchObject({ focus: target });
    resolve(events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null })));
    await attached;
    const { rows, jump, phase } = store.getState().entries[KEY];
    expect(phase).toBe('live');
    const group = rows.find((row) => row.kind === 'group');
    expect(group?.kind === 'group' && group.expanded && group.cells.some((cell) => cell.id === target)).toBe(true);
    expect(jump).toMatchObject({ rowId: group!.id, focus: target, align: 'center' });
  });

  // L197: the host's agent lookup for a key names an agent no loaded turn launched; set before the key attaches, it
  // applies at the attach, and a key that starts over (a remount's staged restart, a source's reset) keeps it.
  it('applies a key’s agent lookup to its rows, before or after the attach, and keeps it when the key starts over', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('s1', 'SendMessage', { to: 'a912e224', message: 'hi' });
    b.end(['u1']);
    const survey = { taskId: 'a912e224' as TaskId, agentId: 'a912e224' as AgentId, toolUseId: 'ag9' as ToolUseId, name: 'Survey src', glyph: 3, kind: 'agent' as const, subagentType: 'Explore' };
    const lookup = new Map([['a912e224', survey]]);
    const sent = () => {
      store.getState().expandAll(KEY);
      return store.getState().rows(KEY).find((row): row is Extract<Row, { kind: 'agent_message' }> => row.kind === 'agent_message')?.text;
    };
    const store = createTranscriptStore();
    store.getState().setAgents(KEY, lookup);
    await store.getState().attach(KEY, pushSource(b.events).source);
    expect(sent()).toBe('Survey src: hi'); // UX wave U3 (O-12): the message line's words
    store.getState().setAgents(KEY, undefined);
    expect(sent()).toBe('a912e224: hi');
    store.getState().setAgents(KEY, lookup);
    expect(sent()).toBe('Survey src: hi');
    store.getState().detach(KEY);
    await store.getState().attach(KEY, pushSource(b.events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null }))).source); // staged restart
    expect(store.getState().entries[KEY].state.seen.has(`disk:${b.events[0].id}` as EventId)).toBe(true);
    expect(sent()).toBe('Survey src: hi');
  });

  // X3 consumers read the truth: a loaded spill is part of the derived rows.
  describe('reader state folded into the rows', () => {
    it('a spill loads into its cell detail, and a failure is kept with the reason', async () => {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'cat big.log' }, 'm1', 0);
      b.result('t1', 'head…', { structured: { ...BASH_RESULT('head…'), persistedOutputSize: 188_416 }, spillPath: '/cfg/tool-results/t1.txt' });
      b.end(['u1']);
      b.turn('u2');
      b.toolUse('t2', 'Bash', { command: 'ls' }, 'm2', 0);
      b.result('t2', 'a', { structured: BASH_RESULT('a') });
      b.end(['u2']);
      const store = createTranscriptStore();
      await store.getState().attach(KEY, pushSource(b.events).source);
      store.getState().expandAll(KEY, { cells: true });
      const spill = () => {
        const row = store.getState().rows(KEY).find((r) => r.kind === 'cell');
        return row?.kind === 'cell' && row.detail.kind === 'shell' ? row.detail.spill : null;
      };
      expect(spill()).toEqual({
        path: '/cfg/tool-results/t1.txt', bytes: 188_416, state: 'not_loaded', content: null,
        ref: { of: { conversation: 'test-session' }, item: { is: 'spill', toolUseId: 't1' } },
      });
      const before = store.getState().rows(KEY);
      store.getState().setSpill(KEY, '/cfg/tool-results/t1.txt', { state: 'loading' });
      expect(spill()).toMatchObject({ state: 'loading', content: null });
      // Only the spilled cell's row is rebuilt; the other turn's cell keeps its reference.
      expect(store.getState().rows(KEY).filter((row, i) => row !== before[i] && row.kind !== 'time').map((row) => row.id)).toEqual(['cell:t1']);
      store.getState().setSpill(KEY, '/cfg/tool-results/t1.txt', { state: 'loaded', content: 'the whole log' });
      expect(spill()).toMatchObject({ state: 'loaded', content: 'the whole log' });
      store.getState().setSpill(KEY, '/cfg/tool-results/t1.txt', { state: 'failed', content: null, error: 'path outside the engine store' });
      expect(spill()).toMatchObject({ state: 'failed', content: null });
      expect(store.getState().entries[KEY].state.ui.spills.get('/cfg/tool-results/t1.txt')?.error).toBe('path outside the engine store');
    });
  });
});

// P2-C start (2026-10-09): the owner channel's lane and the view (the P2-C document, §7); UX wave U2b (the execution
// document, Interfaces §C): the flag, the open stretches and the jump into a closed record
describe('transcript store: the to-human view', () => {
  function markedTurn() {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Checking. <essential>Mind the migration.</essential>');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('m2', 0, 'Unmarked answer.');
    b.end(['u1']);
    return b;
  }
  // A closed turn of work with no message, and a second one still running.
  function plainTurns() {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('m1', 0, 'Unmarked answer.');
    b.end(['u1']);
    b.turn('u2');
    b.toolUse('t2', 'Bash', { command: 'pwd' });
    b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
    return b;
  }
  const T1 = turnId.ofMessage(uuid('u1'));
  const marked = rowId.text(api('m1'), 0);
  const ui = (store: ReturnType<typeof createTranscriptStore>) => store.getState().entries[KEY].state.ui;
  const turnLine = (store: ReturnType<typeof createTranscriptStore>) => store.getState().rows(KEY).find((row) => row.kind === 'divider' && row.turnId === T1);
  const delta = (b: ReturnType<typeof builder>, text: string, apiId = 'm3') =>
    b.emit('assistant.block.delta', { apiMessageId: api(apiId), blockIndex: 0, blockType: 'text', textDelta: text, thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });

  it('the lane keeps a marked commentary in view, and with a message in the session no turn folds; off, it is P1’s again', async () => {
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(markedTurn().events).source);
    expect(store.getState().rows(KEY).some((row) => row.id === marked)).toBe(false);
    expect(turnLine(store)).toMatchObject({ expanded: false });
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    expect(store.getState().rows(KEY).find((row) => row.id === marked)).toMatchObject({ forHuman: true });
    expect(ui(store).noTurnFold).toBe(true);
    expect(turnLine(store)).toMatchObject({ expanded: true });
    const before = ui(store);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false }); // unchanged: no new state
    expect(ui(store)).toBe(before);
    store.getState().setToHumanView(KEY, { lane: false, tailMessage: false });
    expect(store.getState().rows(KEY).some((row) => row.id === marked)).toBe(false);
    expect(ui(store).noTurnFold).toBe(false);
    expect(turnLine(store)).toMatchObject({ expanded: false });
  });

  it('the flag’s three terms: the stored events, the store’s streaming block, the rows from outside; never without the lane', async () => {
    const b = plainTurns();
    const { source, push } = pushSource(b.events);
    const store = createTranscriptStore();
    await store.getState().attach(KEY, source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    expect(ui(store).noTurnFold).toBe(false); // no message yet: the plain transcript with the turn fold
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: true });
    expect(ui(store).noTurnFold).toBe(true);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false }); // not sticky
    expect(ui(store).noTurnFold).toBe(false);
    store.getState().setToHumanView(KEY, { lane: false, tailMessage: true });
    expect(ui(store).noTurnFold).toBe(false);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    let at = b.events.length;
    delta(b, 'Partial <mess');
    push(b.events.slice(at));
    expect(ui(store).noTurnFold).toBe(false); // a partial tag is no mark
    at = b.events.length;
    delta(b, 'age>Both done');
    push(b.events.slice(at));
    expect(ui(store).noTurnFold).toBe(true); // the store's own streaming block, read by its buffer
    at = b.events.length;
    b.end(['u2'], { terminalReason: 'aborted_streaming' });
    push(b.events.slice(at));
    expect(ui(store).noTurnFold).toBe(false); // an interrupt cut it inside its open mark: no message after all
    at = b.events.length;
    b.turn('u3');
    b.text('m4', 0, '<message>Here it is.</message>');
    push(b.events.slice(at));
    expect(ui(store).noTurnFold).toBe(true); // the stored events
  });

  it('a subagent’s message that comes while no turn runs puts the view in force, and the person’s reply alone does not', async () => {
    const b = plainTurns();
    b.end(['u2']);
    const { source, push } = pushSource(b.events);
    const store = createTranscriptStore();
    await store.getState().attach(KEY, source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    const relayed = (direction: 'from_child' | 'to_child') => push([b.emit('subagent.message', { direction, fromAgentId: null, toAgentId: null, task: 'Count', text: 'Two are off.' })]);
    relayed('to_child');
    expect(ui(store).noTurnFold).toBe(false);
    relayed('from_child');
    expect(ui(store).noTurnFold).toBe(true);
  });

  // A long session read from its transcript: its newest window lies whole inside one turn, whose messages came before it
  it('over a window that holds no message, the view is in force when the source says older history holds one, derived once; not when it says nothing', async () => {
    const attach = async (olderMessage: boolean) => {
      const store = createTranscriptStore();
      const { source, push } = pushSource(plainTurns().events);
      const pages = createStore<OlderPagesState>(() => ({ more: true, loadingOlder: false, olderFailed: null, revision: 0, olderMessage }));
      const paged = { ...source, older: { state: pages, loadOlder: () => {} } };
      await store.getState().attach(KEY, paged);
      const before = turnDerivations.count;
      store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
      return { store, push, paged, pages, derived: turnDerivations.count - before };
    };
    const { store, paged, pages, derived } = await attach(true);
    expect(ui(store).noTurnFold).toBe(true);
    expect(derived).toBe(2); // each turn once
    expect(mirrorRows(store.getState().rows(KEY), ui(store)).some((row) => row.kind === 'record_fold')).toBe(true);
    // read again on return: until the source has answered it cannot say, and the view stands
    store.getState().detach(KEY);
    pages.setState({ more: false, olderMessage: false });
    const back = store.getState().attach(KEY, { ...paged, snapshot: async () => { pages.setState({ more: true, olderMessage: true }); return plainTurns().events; } });
    expect(ui(store).noTurnFold).toBe(true);
    await back;
    expect(ui(store).noTurnFold).toBe(true);

    const none = await attach(false);
    expect(ui(none.store).noTurnFold).toBe(false); // a session that never sent one: the plain transcript
    // RW10 G13: known only once what came first is on screen
    none.pages.setState({ olderMessage: true });
    expect(ui(none.store).noTurnFold).toBe(true);
  });

  it('the flip derives every turn once, and no token batch after it derives any', async () => {
    const b = builder();
    for (let i = 1; i <= 4; i += 1) {
      b.turn(`u${i}`);
      b.toolUse(`t${i}`, 'Bash', { command: 'ls' });
      b.result(`t${i}`, 'ok', { structured: BASH_RESULT('ok') });
      b.text(`a${i}`, 0, 'Unmarked.');
      b.end([`u${i}`]);
    }
    b.turn('u5');
    delta(b, 'Looking at it. ', 'm5');
    const { source, push } = pushSource(b.events);
    const store = createTranscriptStore();
    await store.getState().attach(KEY, source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    expect(ui(store).noTurnFold).toBe(false);
    const turns = store.getState().entries[KEY].state.order.length;
    let derivations = turnDerivations.count;
    let at = b.events.length;
    delta(b, '<message>Found it', 'm5'); // the first mark, in the running turn's streaming block
    push(b.events.slice(at));
    expect(ui(store).noTurnFold).toBe(true);
    expect(turnDerivations.count - derivations).toBe(turns);
    for (const piece of [' and', ' fixed', ' it.']) {
      derivations = turnDerivations.count;
      at = b.events.length;
      delta(b, piece, 'm5');
      push(b.events.slice(at));
      expect(turnDerivations.count - derivations).toBe(0);
    }
  });

  // The whole-branch review's finding 4: an open key names a row, so a stretch can hold two (two opened stretches that
  // since met, or one opened as its run stood and once more by a jump): its `‹ fold to report` folds it in one press.
  it('folding an open stretch takes every open key it holds, and leaves another stretch’s', async () => {
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(markedTurn().events).source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    const stretch = rowId.text(api('m1'), 0); // the marked commentary heads the stretch; its call is inside it
    store.getState().toggleStretch(KEY, 't1');
    store.getState().toggleStretch(KEY, 'elsewhere');
    store.getState().jumpTo(KEY, rowId.text(api('m2'), 0)); // already open by its call's key: nothing more opens
    expect(ui(store).openStretches).toEqual(new Set(['t1', 'elsewhere']));
    store.getState().toggleStretch(KEY, stretch); // a second key of the same stretch, as a press on its closed line writes one
    expect(ui(store).openStretches).toEqual(new Set(['t1', 'elsewhere', stretch]));
    store.getState().toggleStretch(KEY, stretch); // its open line carries the first open key it holds, its head's
    expect(ui(store).openStretches).toEqual(new Set(['elsewhere']));
  });

  // The whole-branch review's second look: a thought with no text keeps a row only while it streams or inside a run;
  // opened while it streams alone, the stretch keeps its opening when the run of its one call unwraps without it.
  it('a stretch opened by a thought with no text stays open once the run of its one call unwraps without the thought', async () => {
    const b = builder();
    b.turn('u0');
    b.text('m0', 0, '<message>Ready.</message>');
    b.end(['u0']);
    b.turn('u1');
    b.emit('assistant.block.delta', { apiMessageId: api('m2'), blockIndex: 0, blockType: 'thinking', textDelta: null, thinkingDelta: '', inputJsonDelta: null, userMessageUuid: null });
    const { source, push } = pushSource(b.events);
    const store = createTranscriptStore();
    await store.getState().attach(KEY, source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    const rows = () => store.getState().entries[KEY].rows;
    const thought = rows().find((row) => row.kind === 'thinking')!;
    store.getState().toggleStretch(KEY, thought.id); // the press on its record line writes the thought's id
    const openLine = () => mirrorRows(rows(), ui(store)).filter((row) => row.kind === 'record_fold').at(-1);
    expect(openLine()).toMatchObject({ open: true });
    let at = b.events.length;
    b.thinking('m2', 0, '');
    b.toolUse('t1', 'Bash', { command: 'ls' }, 'm2', 1);
    push(b.events.slice(at));
    expect(rows().some((row) => row.kind === 'group')).toBe(true);
    expect(openLine()).toMatchObject({ open: true });
    at = b.events.length;
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.end(['u1']);
    push(b.events.slice(at));
    expect(rows().some((row) => row.kind === 'thinking' || row.kind === 'group')).toBe(false); // unwrapped, the thought gone
    expect(openLine()).toMatchObject({ open: true });
  });

  it('a jump in the view to a row a closed record holds opens the stretch that holds it, and only there', async () => {
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(markedTurn().events).source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    const stretch = rowId.text(api('m1'), 0); // the marked commentary has words outside its mark: it heads the stretch
    store.getState().jumpTo(KEY, rowId.text(api('m2'), 0)); // the unmarked answer: folded in the view
    expect(ui(store).openStretches).toEqual(new Set([stretch]));
    expect(store.getState().entries[KEY].jump).toMatchObject({ rowId: rowId.text(api('m2'), 0) });
    expect(ui(store).revealed).toBe(rowId.text(api('m2'), 0)); // still the tab's revealed row
    store.getState().toggleStretch(KEY, stretch);
    store.getState().jumpTo(KEY, marked); // the head is in sight: nothing opens
    expect(ui(store).openStretches).toEqual(new Set());
    store.getState().jumpTo(KEY, cellId.tool(tool('t1'))); // a call: its stretch opens
    expect(ui(store).openStretches).toEqual(new Set([stretch]));
    store.getState().toggleStretch(KEY, stretch);
    store.getState().setView(KEY, 'transcript');
    store.getState().jumpTo(KEY, cellId.tool(tool('t1'))); // the transcript chosen: nothing is the reader's to open
    expect(ui(store).openStretches).toEqual(new Set());
  });

  it('jumps to an assistant text by its message uuid and block index (a mark’s anchor, M6), and says when it has none', async () => {
    const store = createTranscriptStore();
    expect(store.getState().jumpToMessage(KEY, { messageUuid: uuid('m1-u0'), blockIndex: 0 })).toBe(false); // nothing attached
    await store.getState().attach(KEY, pushSource(markedTurn().events).source);
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    expect(store.getState().jumpToMessage(KEY, { messageUuid: uuid('m2-u0'), blockIndex: 0 })).toBe(true); // folded in the record: it opens
    expect(store.getState().entries[KEY].jump).toMatchObject({ rowId: rowId.text(api('m2'), 0) });
    expect(ui(store).openStretches).toEqual(new Set([marked]));
    expect(store.getState().jumpToMessage(KEY, { messageUuid: uuid('m1-u0'), blockIndex: 0 })).toBe(true);
    expect(store.getState().entries[KEY].jump).toMatchObject({ rowId: marked });
    expect(store.getState().jumpToMessage(KEY, { messageUuid: uuid('m1-u0'), blockIndex: 1 })).toBe(false);
    expect(store.getState().jumpToMessage(KEY, { messageUuid: uuid('elsewhere'), blockIndex: 0 })).toBe(false);
  });
});
// P2-C end

// P4-R7z (the P4 spec's Decision Log 92): every source's state reads the to-human plugin's message tool, the one a MAWS
// session messages through, as the desk's sources did under P4-R7x's host-set names, which the store no longer takes.
describe('transcript store: a message tool’s call', () => {
  const PLUGIN = 'mcp__to-human__message';
  function pluginMessageTurn() {
    const b = builder();
    b.turn('u1');
    b.toolUse('m1', PLUGIN, { text: 'Stage 1 is done.' });
    b.result('m1', [{ type: 'text', text: 'sent' }]);
    b.text('a1', 0, 'Done.');
    b.end(['u1']);
    return b;
  }
  const source = (events: SessionEvent[]): TranscriptSource => ({ subscribe: () => () => {}, snapshot: async () => events });

  it('is the message it sends from any source, and from a re-attached key', async () => {
    const { events } = pluginMessageTurn();
    const store = createTranscriptStore();
    const read = (key: string) => {
      store.getState().expandAll(key, { cells: true });
      return store.getState().rows(key).flatMap((row) => (row.kind === 'to_human' ? [`message ${row.toolUseId}`] : row.kind === 'group' ? row.cells.map((cell) => `cell ${cell.toolName}`) : row.kind === 'cell' ? [`cell ${row.toolName}`] : []));
    };
    await store.getState().attach('maws', source(events));
    expect(read('maws')).toEqual(['message m1']);
    store.getState().detach('maws');
    await store.getState().attach('maws', source(events)); // a kept key started over: staged, then installed
    expect(read('maws')).toEqual(['message m1']);
  });
});

// UX wave U1b (Interfaces §B, rule 2; decision 2): the store is told which calls hold a waiting form, and the rows a
// transcript has of those calls today (read from its file; a request a bridge raised, whose row is never withheld) carry
// the mark; nothing else decides it, and every other turn keeps its rows.
describe('transcript store: the calls that hold a waiting form', () => {
  const QUESTIONS = [{ question: 'Which file?', header: 'File', multiSelect: false, options: [{ label: 'a.ts' }, { label: 'b.ts' }] }];
  const ASYNC = 'Your questions are waiting for the human; this call does not wait for them. Their answer will reach you in a later message that quotes each question. Go on with work that does not depend on it.';
  function waitingTurns() {
    const b = builder();
    b.turn('u1');
    b.toolUse('q-async', 'mcp__sminos__AskUserQuestion', { questions: QUESTIONS, async: true });
    b.result('q-async', ASYNC);
    b.text('m1', 0, 'Asked; going on.');
    b.end(['u1']);
    b.turn('u2');
    b.toolUse('q-raised', 'AskUserQuestion', { questions: QUESTIONS }); // a terminal's blocking question: no result yet
    b.toolUse('plan-1', 'ExitPlanMode', { plan: '1. Read the notes.' });
    b.toolUse('ask-1', 'mcp__maws__ask', { title: 'Setup', questions: [{ id: 'q1', question: 'Which colour?', modality: 'choice', options: [{ label: 'Red' }] }] });
    b.turn('u3');
    b.toolUse('t1', 'Bash', { command: 'ls' }, 'm3', 0);
    b.result('t1', 'a', { structured: BASH_RESULT('a') });
    return b;
  }
  const marked = (rows: Row[]) => rows.flatMap((row) => ((row.kind === 'question' || row.kind === 'plan' || row.kind === 'ask') && row.waiting === true ? [`${row.kind}:${row.toolUseId}`] : []));
  const calls = (...ids: string[]) => new Set(ids.map((id) => tool(id)));

  it('marks exactly the rows of those calls, file-read and bridge-raised alike, and leaves the other turns’ rows by reference', async () => {
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(waitingTurns().events).source);
    store.getState().expandAll(KEY);
    const before = store.getState().rows(KEY);
    expect(marked(before)).toEqual([]);
    store.getState().setWaitingForms(KEY, calls('q-async', 'q-raised', 'plan-1', 'ask-1'));
    const after = store.getState().rows(KEY);
    expect(marked(after)).toEqual(['question:q-async', 'question:q-raised', 'plan:plan-1', 'ask:ask-1']);
    const third = (rows: Row[]) => rows.filter((row) => row.turnId === turnId.ofMessage(uuid('u3')));
    expect(third(after).length).toBeGreaterThan(0);
    third(after).forEach((row, i) => expect(row).toBe(third(before)[i]));
    // a row whose request left the set loses the mark
    const first = (rows: Row[]) => rows.filter((row) => row.turnId === turnId.ofMessage(uuid('u1')));
    const firstBefore = first(after);
    store.getState().setWaitingForms(KEY, calls('q-raised', 'plan-1', 'ask-1'));
    expect(marked(store.getState().rows(KEY))).toEqual(['question:q-raised', 'plan:plan-1', 'ask:ask-1']);
    expect(first(store.getState().rows(KEY))).not.toEqual(firstBefore);
  });

  // UX wave U1b M3 (§B, rules 1 and 3; proof a): a session MAWS runs streams each request while it waits; its call's row
  // is derived all the same, and no row is made for the request itself
  function pendingTurns() {
    const b = waitingTurns();
    b.emit('question.requested', { requestId: request('r-q'), toolUseId: tool('q-raised'), questions: [{ question: 'Which file?', header: 'File', multiSelect: false, options: [{ label: 'a.ts', description: null, preview: null }] }] });
    b.emit('plan.requested', { requestId: request('r-p'), toolUseId: tool('plan-1'), plan: '1. Read the notes.', input: {} });
    b.toolUse('t2', 'Bash', { command: 'make' }, 'm4', 0);
    b.emit('permission.requested', { requestId: request('r-b'), toolUseId: tool('t2'), toolName: 'Bash', displayName: null, input: { command: 'make' }, description: null, decisionReasonType: null, suggestions: [], blockedPath: null });
    return b;
  }

  it('a waiting plan of a pending request stays in view in a turn the reader collapsed, and in the to-human view never inside a record; one that waits for nothing folds with its turn', async () => {
    const store = createTranscriptStore();
    const b = pendingTurns();
    b.end(['u3']);
    await store.getState().attach(KEY, pushSource(b.events).source);
    const plan = () => store.getState().rows(KEY).find((row) => row.kind === 'plan');
    expect(plan()).toBeUndefined(); // its turn folded: a plan that waits for nothing goes with the turn's work
    store.getState().setWaitingForms(KEY, calls('plan-1'));
    expect(plan()?.toolUseId).toBe('plan-1');
    // the to-human view (U2b's mirror, UC-3): a plan is never inside a record, waiting or answered
    const mirrored = (rows: readonly Row[]) => mirrorRows(rows, { openStretches: new Set<string>() });
    expect(mirrored(store.getState().rows(KEY)).filter((row) => row.kind === 'plan').map((row) => row.toolUseId)).toEqual([tool('plan-1')]);
    store.getState().expandAll(KEY);
    store.getState().setWaitingForms(KEY, new Set());
    expect(mirrored(store.getState().rows(KEY)).filter((row) => row.kind === 'plan').map((row) => row.toolUseId)).toEqual([tool('plan-1')]);
  });
});

// Board ticket 852: a run of one is toggled by its run's id, which the store resolves to its row; a run whose id is the
// same (a later copy of the same call, as a replay's echo of a seeded history draws one) is resolved as itself first,
// so its own turn is derived again and it opens.
describe('a run’s toggle beside a run of one of the same call', () => {
  it('opens the run itself, not the run of one before it', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('x', 'Bash', { command: 'printf R3' }, 'm1', 0);
    b.result('x', 'R3', { structured: BASH_RESULT('R3') });
    b.end(['u1']);
    b.turn('u2');
    b.toolUse('x', 'Bash', { command: 'printf R3' }, 'm2', 0); // the same call, again, in a turn still open
    b.result('x', 'R3', { structured: BASH_RESULT('R3') });
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(b.events).source);
    const first = store.getState().entries[KEY].state.order[0];
    store.getState().toggleTurn(KEY, first);
    const run = rowId.group(cellId.tool(tool('x')));
    expect(store.getState().rows(KEY).filter((row) => row.kind === 'cell' || row.kind === 'group').map((row) => `${row.kind}:${row.id}`)).toEqual([`cell:${cellId.tool(tool('x'))}`, `group:${run}`]);
    store.getState().toggleGroup(KEY, run);
    const group = store.getState().rows(KEY).find((row) => row.kind === 'group');
    expect(group?.kind === 'group' && group.expanded).toBe(true);
  });

  // The fix wave of 2026-11-24 (finding 2): the run of one's own toggle, by the id its line presses, opens it, in its own
  // turn, and leaves the later run of the same call as it was; the engine's site keeps the run's id.
  it('opens the run of one itself, by the id its line presses, not the later run of the same call', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('x', 'Bash', { command: 'printf R3' }, 'm1', 0);
    b.result('x', 'R3', { structured: BASH_RESULT('R3') });
    b.end(['u1']);
    b.turn('u2');
    b.toolUse('x', 'Bash', { command: 'printf R3' }, 'm2', 0);
    b.result('x', 'R3', { structured: BASH_RESULT('R3') });
    const store = createTranscriptStore();
    await store.getState().attach(KEY, pushSource(b.events).source);
    store.getState().toggleTurn(KEY, store.getState().entries[KEY].state.order[0]);
    const lone = () => store.getState().rows(KEY).find((row): row is Extract<Row, { kind: 'cell' }> => row.kind === 'cell')!;
    store.getState().toggleGroup(KEY, runOfOneId(lone()));
    const group = store.getState().rows(KEY).find((row) => row.kind === 'group');
    expect([lone().runExpanded, group?.kind === 'group' && group.expanded]).toEqual([true, false]);
    expect(runOfOneId(lone())).not.toBe(rowId.group(cellId.tool(tool('x')))); // a key of its turn's, not the run's site id
  });
});

// perf-under-load M4 (board 951; the spec's Design §6, "Retention is bounded"): a detached transcript keeps its derived
// state only while it is among the 16 most recently shown keys. An evicted key keeps what the reader opened and where
// they follow, drops its events and rows, and hydrates on return as on its first open.
describe('detached transcripts', () => {
  const keyOf = (n: number) => `detached-${n}`;
  async function opened(store: ReturnType<typeof createTranscriptStore>, key: string) {
    await store.getState().attach(key, pushSource(twoTurns().events).source);
  }

  it('the seventeenth detached key drops the oldest’s events and rows and keeps its reader state', async () => {
    expect(DETACHED_KEPT).toBe(16);
    const store = createTranscriptStore();
    await opened(store, keyOf(0));
    const first = store.getState().entries[keyOf(0)]!.state.order[0]!;
    store.getState().toggleTurn(keyOf(0), first); // the reader opens the first turn
    store.getState().setFollowing(keyOf(0), false); // and reads back up the transcript
    const opens = store.getState().rows(keyOf(0)).length;
    store.getState().detach(keyOf(0));
    for (let n = 1; n < DETACHED_KEPT; n++) {
      await opened(store, keyOf(n));
      store.getState().detach(keyOf(n));
    }
    expect(store.getState().entries[keyOf(0)]).toBeDefined(); // sixteen detached: all kept
    await opened(store, keyOf(DETACHED_KEPT));
    store.getState().detach(keyOf(DETACHED_KEPT));
    expect(store.getState().entries[keyOf(0)]).toBeUndefined();
    expect(store.getState().rows(keyOf(0))).toEqual([]);
    for (let n = 1; n <= DETACHED_KEPT; n++) expect(store.getState().entries[keyOf(n)]).toBeDefined();
    // on return it opens through its loading state, with what the reader opened and where they follow
    const fake = pushSource(twoTurns().events);
    const attaching = store.getState().attach(keyOf(0), fake.source);
    expect(store.getState().entries[keyOf(0)]).toMatchObject({ phase: 'hydrating', rows: [], following: false });
    await attaching;
    expect(store.getState().rows(keyOf(0))).toHaveLength(opens);
    expect(store.getState().entries[keyOf(0)]!.state.ui.expandedTurns.has(first)).toBe(true);
  });

  it('a key left and opened again keeps its rows while it is open, however many others are left after it', async () => {
    const store = createTranscriptStore();
    await opened(store, KEY);
    store.getState().detach(KEY);
    await opened(store, KEY);
    for (let n = 0; n <= DETACHED_KEPT; n++) {
      await opened(store, keyOf(n));
      store.getState().detach(keyOf(n));
    }
    expect(store.getState().rows(KEY)).not.toEqual([]);
  });

  it('counts a key from its last detach: one shown again since is kept, and an attached key is never let go', async () => {
    const store = createTranscriptStore();
    await opened(store, 'held');
    for (let n = 0; n <= DETACHED_KEPT; n++) {
      if (n === DETACHED_KEPT) {
        await store.getState().attach(keyOf(0), pushSource(twoTurns().events).source); // the oldest, shown again
        store.getState().detach(keyOf(0));
      }
      await opened(store, keyOf(n));
      store.getState().detach(keyOf(n));
    }
    expect(store.getState().entries[keyOf(0)]).toBeDefined();
    expect(store.getState().entries[keyOf(1)]).toBeUndefined(); // the oldest detach
    expect(store.getState().entries.held).toBeDefined();
    expect(store.getState().attached('held')).toBe(true);
  });

  // Round 1 (finding 4): what the reader chose is seeded into the key's new entry, so a return that is left before its
  // read lands, or whose first read fails, keeps it for the next return.
  it('an evicted key keeps the reader’s choices through a return left before its read lands, and one whose read fails', async () => {
    const store = createTranscriptStore();
    await opened(store, keyOf(0));
    const first = store.getState().entries[keyOf(0)]!.state.order[0]!;
    store.getState().toggleTurn(keyOf(0), first);
    store.getState().setFollowing(keyOf(0), false);
    const evict = async () => {
      store.getState().detach(keyOf(0));
      for (let n = 1; n <= DETACHED_KEPT; n++) {
        await opened(store, keyOf(n));
        store.getState().detach(keyOf(n));
      }
      expect(store.getState().entries[keyOf(0)]).toBeUndefined();
    };
    const choices = () => ({ expanded: store.getState().entries[keyOf(0)]!.state.ui.expandedTurns.has(first), following: store.getState().entries[keyOf(0)]!.following });
    await evict();
    void store.getState().attach(keyOf(0), { subscribe: () => () => {}, snapshot: () => new Promise<SessionEvent[]>(() => {}) }); // a read that never lands
    expect(choices()).toEqual({ expanded: true, following: false });
    await evict(); // left before it landed, and evicted again
    await store.getState().attach(keyOf(0), { subscribe: () => () => {}, snapshot: () => Promise.reject(new Error('no host')) });
    expect(store.getState().entries[keyOf(0)]!.phase).toBe('failed');
    expect(choices()).toEqual({ expanded: true, following: false });
    await evict();
    await store.getState().attach(keyOf(0), pushSource(twoTurns().events).source);
    expect(store.getState().entries[keyOf(0)]!.phase).toBe('live');
    expect(choices()).toEqual({ expanded: true, following: false });
    expect(store.getState().rows(keyOf(0)).length).toBeGreaterThan(0);
  });

  // Landing 2 review (scalpel-2#2): a key that reads its history again installs it under what the reader chose while
  // the read was out, not under the choices it started with: the report/transcript toggle and a turn opened during a
  // slow read both survive the read landing, for an evicted key and for a kept one.
  it('keeps a reader’s choice made while a key reads its history again', async () => {
    for (const evicted of [true, false]) {
      const store = createTranscriptStore();
      await opened(store, keyOf(0));
      const first = store.getState().entries[keyOf(0)]!.state.order[0]!;
      store.getState().detach(keyOf(0));
      if (evicted) {
        for (let n = 1; n <= DETACHED_KEPT; n++) {
          await opened(store, keyOf(n));
          store.getState().detach(keyOf(n));
        }
        expect(store.getState().entries[keyOf(0)]).toBeUndefined();
      }
      let answer: (events: SessionEvent[]) => void = () => {};
      const back = store.getState().attach(keyOf(0), { subscribe: () => () => {}, snapshot: () => new Promise((resolve) => (answer = resolve)) });
      store.getState().setView(keyOf(0), 'transcript'); // the toggle, while the read is out
      store.getState().toggleTurn(keyOf(0), first);
      answer(twoTurns().events.map((event) => ({ ...event, id: `disk:${event.id}` as EventId, seq: null })));
      await back;
      const { phase, state } = store.getState().entries[keyOf(0)]!;
      expect(phase).toBe('live');
      expect({ view: state.ui.view, opened: state.ui.expandedTurns.has(first) }, evicted ? 'evicted' : 'kept').toEqual({ view: 'transcript', opened: true });
    }
  });

  // Landing 2 review (sweep#5): a key somebody keeps (the turn Review shows) is neither evicted nor counted while kept.
  // Let go, it is the most recent detach, and the count goes on from there.
  it('a kept key is not evicted while kept, and is the most recent detach once let go', async () => {
    const store = createTranscriptStore();
    await opened(store, keyOf(0));
    const release = store.getState().keep(keyOf(0));
    store.getState().detach(keyOf(0));
    for (let n = 1; n <= DETACHED_KEPT + 1; n++) {
      await opened(store, keyOf(n));
      store.getState().detach(keyOf(n));
    }
    expect(store.getState().entries[keyOf(0)], 'kept').toBeDefined();
    expect(store.getState().entries[keyOf(1)], 'the oldest not kept').toBeUndefined();
    release();
    release(); // lets go once
    expect(store.getState().entries[keyOf(0)], 'let go, the most recent detach').toBeDefined();
    expect(store.getState().entries[keyOf(2)], 'which pushes the oldest out').toBeUndefined();
    for (let n = 3; n <= DETACHED_KEPT + 1; n++) expect(store.getState().entries[keyOf(n)]).toBeDefined();
    await opened(store, 'later');
    store.getState().detach('later');
    expect(store.getState().entries[keyOf(3)]).toBeUndefined();
    expect(store.getState().entries[keyOf(0)]).toBeDefined();
  });
});

// Round 2 (perf-under-load M4, board 951): the first notice shows a key that is attached but not yet hydrating. Whoever
// hears it may join the attachment, or let it go, and the attach honours both.
describe('the first notice of an attach', () => {
  // A source whose snapshot waits for the test, and which counts its live subscriptions.
  function slowSource() {
    let answer: (events: SessionEvent[]) => void = () => {};
    let subscriptions = 0;
    let reads = 0;
    const source: TranscriptSource = {
      subscribe() {
        subscriptions += 1;
        return () => (subscriptions -= 1);
      },
      snapshot: () => {
        reads += 1;
        return new Promise<SessionEvent[]>((resolve) => (answer = resolve));
      },
    };
    return { source, answer: (events: SessionEvent[] = []) => answer(events), subscriptions: () => subscriptions, reads: () => reads };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('a holder who joins or retries at that notice waits for the one hydration, as the first holder does', async () => {
    for (const join of ['attach', 'retry'] as const) {
      const store = createTranscriptStore();
      const slow = slowSource();
      let joined: Promise<void> | null = null;
      let asked = false;
      const off = store.subscribe(() => {
        if (asked || !store.getState().attached('k')) return;
        asked = true;
        joined = join === 'attach' ? store.getState().attach('k', slow.source) : store.getState().retry('k');
      });
      const first = store.getState().attach('k', slow.source);
      off();
      let done = false;
      void joined!.then(() => (done = true));
      await settle();
      expect(done, `${join}: not before the read is answered`).toBe(false);
      slow.answer();
      await first;
      await joined;
      expect(store.getState().entries.k?.phase, join).toBe('live');
      expect(slow.reads(), `${join}: one read`).toBe(1);
      expect(slow.subscriptions(), `${join}: one subscription`).toBe(1);
    }
  });

  it('a holder who lets the key go at that notice leaves nothing subscribed, and the attach still resolves', async () => {
    for (const letGo of ['detach', 'drop', 'replace'] as const) {
      const store = createTranscriptStore();
      const slow = slowSource();
      const other = slowSource();
      let done = false;
      const off = store.subscribe(() => {
        if (done || !store.getState().attached('k')) return;
        done = true;
        if (letGo === 'detach') store.getState().detach('k');
        else if (letGo === 'drop') store.getState().drop('k');
        else void store.getState().attach('k', other.source);
      });
      const first = store.getState().attach('k', slow.source);
      off();
      await first;
      expect(slow.subscriptions(), letGo).toBe(0);
      expect(store.getState().attached('k'), letGo).toBe(letGo === 'replace');
    }
  });
});
