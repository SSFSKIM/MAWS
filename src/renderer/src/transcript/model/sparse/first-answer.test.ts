// G13 acceptance 4. Exercise the readers themselves. The host suite separately
// compares whole with light, and tests that the bounded cutter uses this index.
// Here we force every possible edge, with all text present, to isolate sparsity.
import { describe, expect, it } from 'vitest';
import { acrossTurns, everyKind, launchOf, streamingTurn } from '../../../../../../test/support/launches';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { liveEventIdOf } from '@shared/graph/event-id';
import { LaunchThings, type Indexed } from '@shared/host/launch-things';
import { WITNESS_BYTES, isLeftOut } from '@shared/graph/light-event';
import { saidAndDone } from '../../../panel/summary/last-turn';
import { initiatingPrompt } from '../../../request-card/initiating-prompt';
import { applyAsksOf, askSheet, resetAskSheets } from '../../../tools/maws/ask/store';
import { applyTaskEvents, emptyGraph, type TaskGraph } from '../../../tools/agents/model/task-graph';
import { createdCrons } from '../../../tools/agents/model/scheduled';
import { holdsMessage, liveMarkedRowIds } from '../../../owner/view/mirror';
import { turnActivity } from '../activity';
import { blockedStates, hiddenTurnsOf } from '../blocked';
import { factRows, rowsOf, turnRows, withAllExpanded } from '../derive';
import { pluginLines, rosterOf } from '../plugins';
import { applyEvents, createState, runningTurn, type TranscriptState } from '../reduce';

const app = 'session' as AppSessionId;

// A projection of a *full* fold through the same edge (including an
// interrupted stream), not a projection guessed from the sparse rows.
function drawn(state: TranscriptState) {
  const current = runningTurn(state);
  const open = current === null ? [] : turnRows(state, current);
  return { rows: rowsOf(withAllExpanded(state)), open };
}
function fold(events: SessionEvent[], state: TranscriptState, graph: TaskGraph, olderMessage: boolean) {
  const facts = factRows(withAllExpanded(state));
  const work = turnActivity(state);
  const said = saidAndDone(state);
  const orders = work.filter((t) => t.origin === 'human');
  const after = orders.at(-1)?.startedAt;
  resetAskSheets();
  applyAsksOf(app, events);
  const tasks = new Map([...graph.tasks].filter(([, node]) => node.status === 'running' || (node.endedAt && (!after || node.endedAt >= after))));
  const byToolUse = [...graph.byToolUse].filter(([, id]) => tasks.has(id));
  return {
    running: runningTurn(state), pending: [...state.pending], cwd: state.cwd,
    agents: { tasks, order: graph.order.filter((id) => tasks.has(id)), byToolUse,
      issuer: byToolUse.map(([id]) => graph.issuer.get(id)), monitors: byToolUse.filter(([id]) => graph.monitorCalls.has(id)) },
    asks: [...askSheet(app).getState().asks],
    questions: [...state.index.sheet.current].filter(([, line]) => !line.outcome),
    blocked: [...blockedStates(facts, hiddenTurnsOf(state))].filter(([, item]) => item.grant !== 'read'),
    plugins: pluginLines(state.pluginStatus), panes: rosterOf(events), jobs: createdCrons(work),
    view: olderMessage || holdsMessage(facts, liveMarkedRowIds(state)), said,
    prompt: initiatingPrompt(facts, work), drawn: drawn(state),
  };
}

function index(events: SessionEvent[]) {
  const things = new LaunchThings();
  const places = events.map((e, order): Indexed => {
    const at = { id: e.id, seq: e.seq, json: JSON.stringify(e), order };
    things.add(e, at);
    return at;
  });
  return { things, places };
}

const place = (p: Indexed) => ({ seq: p.seq!, idx: liveEventIdOf(p.id)!.n });
const weight = (p: Indexed) => new TextEncoder().encode(p.json!).length;
function compare(events: SessionEvent[], name: string, pages: boolean) {
  const { things, places } = index(events);
  const whole = applyEvents(createState(null, null), events);
  const graph = applyTaskEvents(emptyGraph(), events);
  const expected = fold(events, whole, graph, false);
  const projected = places.map((p) => drawn(applyEvents(createState(null, null, place(p)), events)));
  for (let cut = 0; cut < events.length; ++cut) {
    const part = places.slice(cut);
    const before = things.witnesses(part, true, WITNESS_BYTES, weight);
    expect(before.short).toEqual({});
    const held = new Set([...before.events, ...part].map((p) => p.order));
    for (let at = cut; ; ) {
      const first = places[at]!;
      const sparse = events.filter((_, i) => held.has(i));
      const got = fold(sparse, applyEvents(createState(null, null, place(first)), sparse), applyTaskEvents(emptyGraph(), sparse), things.messageBefore(first));
      check(got, { ...expected, drawn: projected[at]! }, name + ' opened at ' + cut + ', paged to ' + first.id + ' ' + events[at]!.kind);
      if (!pages || at === 0) break;
      const next = Math.max(0, at - 8);
      const page = places.slice(next, at);
      const earlier = things.witnesses(page, false, WITNESS_BYTES, weight);
      for (const p of [...earlier.events, ...page]) held.add(p.order);
      at = next;
    }
  }
}

function check(got: ReturnType<typeof fold>, expected: ReturnType<typeof fold>, label: string) {
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) expect(got[key], label + ': ' + key).toEqual(expected[key]);
}

// A new reader at each event, then each event live. A take-back is a new
// opening: the window doesn't know what an absent earlier message replaced.
function followed(events: SessionEvent[]) {
  const expected = events.map((_, n) => {
    const all = events.slice(0, n + 1);
    return fold(all, applyEvents(createState(null, null), all), applyTaskEvents(emptyGraph(), all), false);
  });
  for (let at = 0; at < events.length; ++at) {
    let sparse: SessionEvent[] = [];
    let state = createState(null, null);
    let graph = emptyGraph();
    let older = false;
    for (let n = at; n < events.length; ++n) {
      const event = events[n]!;
      let added = [event];
      if (n === at || event.kind === 'boundary.retraction' || event.kind === 'boundary.rewind' || (event.kind === 'assistant.block.complete' && event.supersedes.length > 0)) {
        const { things, places } = index(events.slice(0, n + 1));
        const first = places[at]!;
        const part = places.slice(at);
        const before = things.witnesses(part, true, WITNESS_BYTES, weight);
        added = [...before.events, ...part].map((p) => events[p.order]!);
        sparse = [];
        graph = emptyGraph();
        state = createState(null, null, place(first));
        older = things.messageBefore(first);
      }
      sparse.push(...added);
      state = applyEvents(state, added);
      graph = applyTaskEvents(graph, added);
      const got = fold(sparse, state, graph, older);
      const all = applyEvents(createState(null, null, state.from), events.slice(0, n + 1));
      check(got, { ...expected[n]!, drawn: drawn(all) }, 'open ' + at + ', after ' + event.id + ' ' + event.kind);
    }
  }
}

describe('same present', () => {
  it('draws the contiguous pieces of a streaming block, then the completion even with only its first delta kept', () => {
    const events = streamingTurn();
    const { things, places } = index(events);
    const from = place(places.at(-3)!);
    const part = places.slice(-3, -1);
    const sparse = [...things.witnesses(part, true, WITNESS_BYTES, weight).events, ...part].map((p) => events[p.order]!);
    const live = applyEvents(createState(null, null, from), sparse);
    const answer = (state: TranscriptState) => rowsOf(state).find((r) => r.kind === 'assistant_text');
    expect(answer(live)).toMatchObject({ live: true, markdown: ' more work' });
    expect(rowsOf(live).find((r) => r.kind === 'divider')).toHaveProperty('partial');
    const whole = { live: false, markdown: 'Some missing more work' };
    expect(answer(applyEvents(live, events.slice(-1)))).toMatchObject(whole);
    expect(answer(applyEvents(createState(null, null, from), [...sparse.slice(0, -2), events.at(-1)!]))).toMatchObject(whole);
    expect(answer(applyEvents(createState(null, null), events.slice(0, -1)))).toMatchObject({ ...whole, live: true });
  });
  it.each(['grant', 'plain', 'exit', 'refused', 'sent', 'unsent', 'artifact', 'withdrawn', 'failure'] as const)('%s across turns', (name) => {
    const events = acrossTurns(name);
    if (name === 'withdrawn') expect(saidAndDone(applyEvents(createState(null, null), events)).said?.text).toBe('Some work');
    compare(events, name, true);
    followed(events);
  });
  it('every real kind, every cut', () => compare(everyKind().filter((e) => !isLeftOut(e)), 'all', true), 30_000);
  it('answered, revised, named, rewound and taken back across turns', () => compare(acrossTurns(), 'across', true), 30_000);
  it('and after every later event', () => {
    followed(everyKind().filter((e) => !isLeftOut(e)));
    followed(acrossTurns());
    followed(streamingTurn());
  }, 30_000);
  it('generated launches', () => {
    for (const seed of [3, 7, 9]) compare(launchOf(seed, { acts: 20, huge: 512 }).filter((e) => !isLeftOut(e)), 'seed ' + seed, false);
  }, 30_000);
});
