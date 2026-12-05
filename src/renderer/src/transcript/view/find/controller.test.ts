// UX wave U3b, landing 2 (M9; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 28, 29,
// 30 and 33, Interfaces §K, the unit halves of acceptance 17 to 21): find's controller over a real transcript store. It
// counts every match of the loaded session, folded parts included; steps through them, wrapping; opens what holds the
// current one and closes it at the next, leaving what the reader toggled; keeps its count current while the session
// streams, deriving only the turn that changed and reading only the rows that changed; and walks older pages until the
// count grows. The view's half (the bar, the marks, the reveal's geometry) is M10's: here the reveal is a fake that
// records what it is given and opens what a clipping chain would.
// The rows' module graph loads as the app loads it, before the find chunk (which the app imports once the transcript is
// drawn): entered through the find chunk instead, it can draw a row before its own module has finished evaluating.
import '../rows/Row';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createFindController, PAGE_CHECK_MS, QUERY_QUIET_MS, RECOUNT_MS, type FindController, type FindPages } from './controller';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import type { OlderPagesView } from '../../../lane-a/view/older-pages';
import { liveMarkedRowIds, mirrorRows } from '../../../owner/view/mirror';
import { itemFor, type RequestEvent } from '../../../request-card/test-requests';
import { useAttention } from '../../../stores/attention';
import { createTranscriptStore } from '../../../stores/transcript';
import { queueOnly, turnDerivations } from '../../model/derive';
import { matchesIn } from '../../model/find';
import { rowId, turnId } from '../../model/keys';
import type { Row, RowId } from '../../model/rows';
import { api, BASH_RESULT, builder, request, tool, uuid, type Builder } from '../../model/test-events';
import type { TranscriptSource } from '../../source/types';
import { Disclosures } from '../context';
import type { TranscriptListHandle } from '../Transcript';
import type { PassClock } from './pass';
import { FIND_PART } from './scope';

const KEY = 'find-session';
const text = (id: string) => rowId.text(api(id), 0);
const turn = (id: string) => turnId.ofMessage(uuid(id));

// Every drawing of a part is read in a document of its own (`drawnWordsOf`): counted, a row that did not change is
// never drawn again
let reads: MockInstance<DOMImplementation['createHTMLDocument']>;
beforeEach(() => {
  useAttention.getState().applySnapshot([], TEST_MACHINE);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  reads = vi.spyOn(document.implementation, 'createHTMLDocument');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// A source whose batches the test pushes, and whose history an older page can join (the store hydrates again from it)
function testSource(events: SessionEvent[]) {
  let history = events;
  let listener: ((batch: SessionEvent[]) => void) | null = null;
  let rebuild: (() => void) | null = null;
  const source: TranscriptSource = {
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(history),
    onRebuild(l) {
      rebuild = l;
      return () => (rebuild = null);
    },
  };
  return {
    source,
    push(batch: SessionEvent[]) {
      history = [...history, ...batch];
      listener?.(batch);
    },
    prepend(older: SessionEvent[]) {
      history = [...older, ...history];
      rebuild?.();
    },
    // the session read again as other words (a source rebuilt from its history)
    replace(events: SessionEvent[]) {
      history = events;
      rebuild?.();
    },
  };
}

// An older page's events, with ids of their own and times before the session's
function olderPage(make: (b: Builder) => void): SessionEvent[] {
  const b = builder('2026-09-27T10:00:00.000Z');
  make(b);
  return b.events.map((event) => ({ ...event, id: `old-${event.id}` }) as unknown as SessionEvent);
}

function answered(b: Builder, u: string, words: string, m = `m-${u}`) {
  b.turn(u, `prompt ${u}`);
  b.text(m, 0, words);
  b.end([u]);
}
// A closed turn whose commentary (folded with its work while the turn is closed) holds `words`
function worked(b: Builder, u: string, words: string) {
  b.turn(u, `prompt ${u}`);
  b.text(`c-${u}`, 0, words);
  b.toolUse(`t-${u}`, 'Bash', { command: 'ls' }, `c-${u}`, 1);
  b.result(`t-${u}`, 'ok', { structured: BASH_RESULT('ok') });
  b.text(`a-${u}`, 0, `Done with ${u}.`);
  b.end([u]);
}

// A scope as MAWS draws one, holding `words`: what the reveal is handed a range in
function drawnScope(scope: string, words: string): Element {
  const row = document.createElement('div');
  const part = document.createElement('div');
  part.setAttribute(FIND_PART, scope);
  part.textContent = words;
  row.append(part);
  return row;
}

interface Options {
  clock?: PassClock;
  pages?: FindPages | null;
  frame?: () => Promise<void>;
  drawn?: (store: ReturnType<typeof createTranscriptStore>) => readonly Row[];
  reveal?: (range: Range, open: (disclosure: string) => void, stale: () => boolean, resolve: () => Range | null) => void | Promise<void>;
  queueOnly?: (row: Row) => boolean;
}

async function harness(events: SessionEvent[], options: Options = {}) {
  const store = createTranscriptStore();
  const fake = testSource(events);
  await store.getState().attach(KEY, fake.source);
  const disclosures = new Disclosures();
  const log: string[] = [];
  const elements = new Map<RowId, Element>();
  let first = 0;
  const list = { firstVisibleIndex: () => first } as unknown as TranscriptListHandle;
  // what the controller asks of the store and the disclosures, in order
  const actions = store.getState();
  store.setState({
    jumpTo: (key, id, jump) => {
      log.push(`jump ${id}${jump?.focus === false ? '' : ' (takes the focus)'}`);
      actions.jumpTo(key, id, jump);
    },
    toggleTurn: (key, id) => {
      log.push(`toggle turn ${id}`);
      actions.toggleTurn(key, id);
    },
    toggleGroup: (key, id) => {
      log.push(`toggle run ${id}`);
      actions.toggleGroup(key, id);
    },
    toggleStretch: (key, id) => {
      log.push(`toggle stretch ${id}`);
      return actions.toggleStretch(key, id);
    },
  });
  const open = disclosures.open;
  const close = disclosures.close;
  disclosures.open = (id) => {
    log.push(`open ${id}`);
    open(id);
  };
  disclosures.close = (id) => {
    log.push(`close ${id}`);
    close(id);
  };
  const controller = createFindController({
    storeKey: KEY,
    store,
    disclosures,
    list: () => list,
    drawn: () => options.drawn?.(store) ?? store.getState().entries[KEY].rows,
    mounted: (row) => elements.get(row) ?? null,
    pages: () => options.pages ?? null,
    queueOnly: options.queueOnly ?? (() => false),
    clock: options.clock ?? { now: () => 0, yield: () => Promise.resolve() },
    frame: options.frame ?? (() => Promise.resolve()),
    reveal: async (resolve, openClip, stale) => {
      const range = resolve()!; // M10's fix wave: the reveal reads the current match's range again at each of its passes
      log.push(`reveal “${range.toString()}”`);
      await options.reveal?.(range, openClip, stale, resolve);
    },
  });
  const rows = () => store.getState().entries[KEY].rows;
  return {
    store,
    fake,
    controller,
    disclosures,
    log,
    elements,
    rows,
    ui: () => store.getState().entries[KEY].state.ui,
    viewFrom(row: RowId) {
      first = options.drawn ? options.drawn(store).findIndex((r) => r.id === row) : rows().findIndex((r) => r.id === row);
    },
  };
}

// A query typed, its quiet over, and its count shown
async function search(controller: FindController, query: string): Promise<void> {
  controller.setQuery(query);
  await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
}
const counted = (controller: FindController) => {
  const { total, current, phase } = controller.state();
  return { total, current, phase };
};
// Which row holds the current match, by the matches the marks read
const currentRow = (controller: FindController, rows: readonly RowId[]) => rows.find((row) => controller.matchesOf(row).some((match) => match.current));

describe('what find opens and closes: a disclosure set outright', () => {
  it('opens and closes a disclosure, telling its listeners only when it changed', () => {
    const disclosures = new Disclosures();
    const heard = vi.fn();
    disclosures.subscribe(heard);
    disclosures.open('line:r1');
    disclosures.open('line:r1');
    expect(disclosures.isOpen('line:r1')).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    disclosures.close('line:r1');
    disclosures.close('line:r1');
    expect(disclosures.isOpen('line:r1')).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('the count and the current match (acceptance 17; decision 30)', () => {
  function threeTurns() {
    const b = builder();
    answered(b, 'u1', 'The gauge reads north.', 'm1');
    answered(b, 'u2', 'A gauge, and another gauge.', 'm2');
    answered(b, 'u3', 'Last gauge here.', 'm3');
    return b.events;
  }
  const answers = [text('m1'), text('m2'), text('m3')];

  it('counts nothing below the minimum, says it is searching until its first count, then steps through every match and wraps', async () => {
    const { controller } = await harness(threeTurns());
    controller.open();
    expect(controller.state()).toMatchObject({ open: true, phase: 'idle', total: 0, current: 0 });
    await search(controller, 'ga');
    expect(counted(controller)).toEqual({ total: 0, current: 0, phase: 'idle' });
    controller.setQuery('gauge');
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS - 1);
    expect(controller.state().phase, 'no count while the keystroke’s quiet lasts').toBe('idle');
    const phases: string[] = [];
    controller.subscribe(() => phases.push(controller.state().phase));
    await vi.advanceTimersByTimeAsync(1);
    expect(phases[0], 'no partial count: “Searching…” until the pass ends').toBe('indexing');
    await vi.advanceTimersByTimeAsync(0);
    expect(counted(controller)).toEqual({ total: 4, current: 1, phase: 'ready' });
    expect(currentRow(controller, answers)).toBe(text('m1'));
    const steps = [1, 1, 1, 1, -1, -1].map((direction) => {
      controller.step(direction as 1 | -1);
      return controller.state().current;
    });
    expect(steps).toEqual([2, 3, 4, 1, 4, 3]);
    expect(controller.matchesOf(text('m2')).map((match) => match.current)).toEqual([false, true]);
  });

  it('a new query’s current match is the first at or below the view’s top edge, else the last above it', async () => {
    const { controller, viewFrom } = await harness(threeTurns());
    controller.open();
    viewFrom(text('m2'));
    await search(controller, 'gauge');
    expect(counted(controller)).toMatchObject({ total: 4, current: 2 });
    viewFrom(text('m3'));
    await search(controller, 'another');
    expect(counted(controller), 'the only match is above the view: it is the current one').toMatchObject({ total: 1, current: 1 });
  });

  it('goes to each match without taking the keyboard, and keeps the last query when the bar closes: ⌘G on a closed bar opens it on that query and steps from the match it left (M10’s fix wave)', async () => {
    const { controller, log, viewFrom } = await harness(threeTurns());
    controller.open();
    await search(controller, 'gauge');
    controller.step(1);
    expect(log.filter((line) => line.startsWith('jump'))).toEqual([`jump ${text('m1')}`, `jump ${text('m2')}`]);
    controller.close();
    expect(controller.state()).toMatchObject({ open: false, phase: 'idle', total: 0 });
    expect(controller.matchesOf(text('m2')), 'no mark while the bar is closed').toEqual([]);
    viewFrom(text('m3')); // the view is not where the next match is taken from while the last one stands
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.state()).toMatchObject({ open: true, query: 'gauge', phase: 'ready', total: 4, current: 3 });
    expect(log.at(-1)).toBe(`jump ${text('m2')}`);
    controller.close();
    controller.step(-1); // ⇧⌘G: the match before the one it left
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.state()).toMatchObject({ total: 4, current: 2 });
    controller.close();
    controller.open();
    expect(controller.state().query, '⌘F opens an empty bar').toBe('');
  });

  it('⌘G on a closed bar whose last match is gone picks by the view (decision 30)', async () => {
    const { controller, fake, viewFrom } = await harness(threeTurns());
    controller.open();
    await search(controller, 'gauge');
    controller.step(1); // m2's first
    controller.close();
    const b = builder();
    answered(b, 'u1', 'The gauge reads north.', 'm1');
    answered(b, 'u2', 'No match here now.', 'm2');
    answered(b, 'u3', 'Last gauge here.', 'm3');
    fake.replace(b.events);
    await vi.advanceTimersByTimeAsync(0);
    viewFrom(text('m3'));
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.state()).toMatchObject({ total: 2, current: 2 });
  });

  it('a keystroke while the jump waits for its frame reveals nothing of the old match', async () => {
    let frame: (() => void) | null = null;
    const { controller, log, elements } = await harness(threeTurns(), { frame: () => new Promise<void>((resolve) => (frame = resolve)) });
    elements.set(text('m1'), drawnScope('text', 'The gauge reads north.'));
    controller.open();
    await search(controller, 'gauge');
    expect(log).toEqual([`jump ${text('m1')}`]);
    controller.setQuery('north');
    (frame as (() => void) | null)?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(log, 'the old match is not revealed').toEqual([`jump ${text('m1')}`]);
  });

  // The review of the merge with performance under load (2026-12-04): a pane covered while find jumped does not read the
  // list's jump; shown again, find brings its current match into view once more. Only then: a pane merely hidden and
  // shown again (another tab, a minimized window) keeps its scroll and its folds.
  it('hidden then shown with no jump between moves nothing and opens nothing', async () => {
    const { controller, log, elements } = await harness(threeTurns());
    elements.set(text('m1'), drawnScope('text', 'The gauge reads north.'));
    controller.open();
    await search(controller, 'gauge');
    expect(log).toEqual([`jump ${text('m1')}`, 'reveal “gauge”']);
    log.length = 0;
    controller.setShown(false);
    controller.setShown(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual([]);
  });

  it('a jump made while hidden is revealed once on show, and not again on a later hide and show', async () => {
    const { controller, log, elements } = await harness(threeTurns());
    elements.set(text('m1'), drawnScope('text', 'The gauge reads north.'));
    controller.open();
    controller.setShown(false);
    await search(controller, 'gauge');
    expect(log).toEqual([`jump ${text('m1')}`, 'reveal “gauge”']);
    log.length = 0;
    controller.setShown(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(log, 'revealed on show').toEqual([`jump ${text('m1')}`, 'reveal “gauge”']);
    log.length = 0;
    controller.setShown(false);
    controller.setShown(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(log, 'no new jump, no second reveal').toEqual([]);
  });

  it('a jump owed to a hidden pane is dropped when the bar closes before it is shown', async () => {
    const { controller, log, elements } = await harness(threeTurns());
    elements.set(text('m1'), drawnScope('text', 'The gauge reads north.'));
    controller.open();
    controller.setShown(false);
    await search(controller, 'gauge');
    log.length = 0;
    controller.close();
    controller.setShown(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual([]);
  });

  it('Enter before the keystroke’s quiet ends searches at once and goes to that query’s first match', async () => {
    const { controller, log } = await harness(threeTurns());
    controller.open();
    controller.setQuery('north');
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(counted(controller)).toEqual({ total: 1, current: 1, phase: 'ready' });
    expect(log.at(-1)).toBe(`jump ${text('m1')}`);
  });

  it('the reveal resolves the current match’s range again, so a drawing replaced between its frames is followed (M10’s fix wave)', async () => {
    let again: Range | null = null;
    const scope = drawnScope('text', 'The gauge reads north.');
    const { controller, elements } = await harness(threeTurns(), {
      reveal: (_range, _open, _stale, resolve) => {
        scope.firstElementChild!.textContent = 'The gauge reads north.'; // the highlighted body replaces the plain one
        again = resolve();
      },
    });
    elements.set(text('m1'), scope);
    controller.open();
    await search(controller, 'gauge');
    expect((again as Range | null)?.startContainer).toBe(scope.firstElementChild!.firstChild);
    expect((again as Range | null)?.toString()).toBe('gauge');
  });

  it('a keystroke, a step or a close while the reveal waits for its own frame leaves it stale, so it scrolls nothing later (M10)', async () => {
    const seen: (() => boolean)[] = [];
    const { controller, elements } = await harness(threeTurns(), { reveal: (_range, _open, stale) => void seen.push(stale) });
    for (const [m, words] of [['m1', 'The gauge reads north.'], ['m2', 'A gauge, and another gauge.'], ['m3', 'Last gauge here.']]) elements.set(text(m), drawnScope('text', words));
    controller.open();
    await search(controller, 'gauge');
    expect(seen.map((stale) => stale())).toEqual([false]);
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.map((stale) => stale()), 'a step: the reveal before it is stale, its own is not').toEqual([true, false]);
    controller.setQuery('north');
    expect(seen[1](), 'a keystroke').toBe(true);
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    expect(seen.at(-1)!()).toBe(false);
    controller.close();
    expect(seen.at(-1)!(), 'a close').toBe(true);
  });
});

// Proof 14 on a Mac at f52ed8691: the task that ran the pass's last unit went straight on into the count, the marks and
// the jump, and that task missed two budgets. The count and the marks now run in a task of their own after the pass, and
// the jump in another after them; each checks, once its task starts, that it is still the current one.
describe('the tasks at the end of a pass (decision 29; Proof 14)', () => {
  function session(first: string) {
    const b = builder();
    answered(b, 'u1', first, 'm1');
    answered(b, 'u2', 'A gauge, and another gauge.', 'm2');
    answered(b, 'u3', 'Last gauge here.', 'm3');
    return b.events;
  }
  // A clock that logs each read (`runPass` reads it at a task's start and after every unit; it never runs late, so a pass
  // is one task) and each yield, which the test releases: between two `yield` lines of the log runs one task. The bar is
  // open, its first pass done, and "gauge" typed: its pass has run.
  async function stepped() {
    let line: string[] = [];
    const held: (() => void)[] = [];
    const clock: PassClock = {
      now: () => (line.push('clock'), 0),
      yield: () => (line.push('yield'), new Promise<void>((resolve) => held.push(resolve))),
    };
    const h = await harness(session('The gauge reads north.'), { clock });
    line = h.log;
    // the yield the test lets go of (the oldest by default), and the task it starts run out
    const release = async (at = 0) => {
      held.splice(at, 1)[0]?.();
      await vi.advanceTimersByTimeAsync(0);
    };
    h.controller.open();
    await vi.advanceTimersByTimeAsync(0);
    while (held.length > 0) await release(); // the open's pass and its count of no query
    h.controller.subscribe(() => {
      const { phase, current, total } = h.controller.state();
      if (phase === 'ready' && h.log.at(-1) !== `count ${current} / ${total}`) h.log.push(`count ${current} / ${total}`);
    });
    h.controller.setQuery('gauge');
    h.log.length = 0;
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    return { ...h, held, release };
  }
  // The log from the pass's last read of the clock, after its last unit
  const fromLastUnit = (log: readonly string[]) => log.slice(log.lastIndexOf('clock'));
  const jumps = (log: readonly string[]) => log.filter((line) => line.startsWith('jump'));

  it('the count and the marks run after a yield that follows the pass’s last unit, and the jump after a further yield: no two share a task', async () => {
    const { controller, log, release } = await stepped();
    expect(fromLastUnit(log), 'the pass ends and yields before its count').toEqual(['clock', 'yield']);
    expect(controller.state().phase).toBe('indexing');
    expect(controller.matchesOf(text('m1'))).toEqual([]);
    await release();
    expect(fromLastUnit(log), 'the count in a task of its own; the jump waits for the next').toEqual(['clock', 'yield', 'count 1 / 4', 'yield']);
    expect(controller.matchesOf(text('m1')).map((match) => match.current), 'the marks come with the count').toEqual([true]);
    await release();
    expect(fromLastUnit(log)).toEqual(['clock', 'yield', 'count 1 / 4', 'yield', `jump ${text('m1')}`]);
  });

  it('a keystroke between the count and the jump makes the jump do nothing', async () => {
    const { controller, log, release } = await stepped();
    await release();
    expect(log.at(-1), 'the count is shown; the jump waits').toBe('yield');
    controller.setQuery('north');
    await release();
    expect(jumps(log), 'the old match is not gone to').toEqual([]);
  });

  it('a keystroke between the pass and its count makes the count do nothing', async () => {
    const { controller, log, release } = await stepped();
    controller.setQuery('north');
    await release();
    expect(log.filter((line) => line.startsWith('count') || line.startsWith('jump')), 'nothing of the old query is shown').toEqual([]);
    expect(controller.state()).toMatchObject({ query: 'north', phase: 'idle', total: 0 });
  });

  it('a close between the pass and its count, or between the count and the jump, shows and goes to nothing', async () => {
    const before = await stepped();
    before.controller.close();
    await before.release();
    expect(before.controller.matchesOf(text('m1')), 'no mark after the bar closed').toEqual([]);
    expect(before.log.filter((line) => line.startsWith('count') || line.startsWith('jump'))).toEqual([]);
    const between = await stepped();
    await between.release();
    between.controller.close();
    await between.release();
    expect(jumps(between.log)).toEqual([]);
  });

  it('a step between the count and the jump goes to the step’s match in the key’s own task, and the jump that waited does nothing', async () => {
    const { controller, log, release } = await stepped();
    await release();
    controller.step(1);
    expect(log.at(-1), 'a step with the count known jumps at once').toBe(`jump ${text('m2')}`);
    await release();
    expect(jumps(log)).toEqual([`jump ${text('m2')}`]);
    expect(controller.state().current).toBe(2);
  });

  it('a recount between the count and the jump that takes the current match’s words: one jump, to the match after them', async () => {
    const { controller, fake, log, held, release } = await stepped();
    await release(); // the count; the jump to m1 waits
    fake.replace(session('The dial reads north.'));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS); // the recount's pass, which yields before its count
    expect(held, 'the jump’s yield, then the recount’s').toHaveLength(2);
    await release(1); // the recount's count first: m1's words went, so m2's first is current and gone to
    while (held.length > 0) await release();
    expect(controller.state()).toMatchObject({ total: 3, current: 1 });
    expect(jumps(log), 'the jump that waited for m1 does nothing').toEqual([`jump ${text('m2')}`]);
  });

  it('a recount between the count and the jump that keeps the current match: the jump still goes to it', async () => {
    const { controller, fake, log, held, release } = await stepped();
    await release();
    fake.replace(session('The gauge reads north, a gauge.'));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    await release(1);
    while (held.length > 0) await release();
    expect(controller.state()).toMatchObject({ total: 5, current: 1 });
    expect(jumps(log)).toEqual([`jump ${text('m1')}`]);
  });

  it('a recount between the count and the jump that leaves no match: the jump does nothing, since its match is no longer the current one', async () => {
    const { controller, fake, log, held, release } = await stepped();
    await release();
    const b = builder();
    for (const [u, m] of [['u1', 'm1'], ['u2', 'm2'], ['u3', 'm3']]) answered(b, u, 'Nothing to find here.', m);
    fake.replace(b.events);
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    await release(1);
    while (held.length > 0) await release();
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 0, current: 0 });
    expect(jumps(log)).toEqual([]);
  });
});

describe('what is not the transcript’s, and what is very large (the panel’s sweep#3 and scalpel-4#1)', () => {
  it('a prompt the composer’s stack draws while it is unread is not counted, and is once it runs', async () => {
    const b = builder();
    answered(b, 'u1', 'The gauge reads north.', 'm1');
    b.turn('u2', 'count the gauges slowly');
    b.emit('user.message', { messageUuid: uuid('s1'), content: 'and the spare gauge', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    const { controller, rows, fake } = await harness(b.events, { queueOnly: (row) => queueOnly(row, new Set(), 'stacked') });
    const waiting = rows().find((row) => row.kind === 'user' && row.messageUuid === uuid('s1'));
    expect(waiting, 'the stack draws it: the transcript does not').toMatchObject({ unread: true });
    controller.open();
    await search(controller, 'gauge');
    expect(counted(controller)).toMatchObject({ total: 2 });
    expect(controller.matchesOf(waiting!.id)).toEqual([]);
    const at = b.events.length;
    b.end(['u2']);
    b.emit('turn.started', { userMessageUuid: uuid('s1'), origin: 'human' });
    fake.push(b.events.slice(at));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller), 'it runs: the transcript draws it').toMatchObject({ total: 3 });
  });

  it('scans a pasted block of 100,000 characters past ASCII in several tasks, with the matches one scan finds', async () => {
    const paste = Array.from({ length: 7000 }, (_, i) => (i % 700 === 0 ? 'a gauge — here' : 'filler words —')).join('\n');
    expect(paste.length).toBeGreaterThan(100_000);
    const b = builder();
    b.turn('u1', `Look at this\n<pasted_content id="0001">\n${paste}\n</pasted_content id="0001">\nthanks`);
    b.text('m1', 0, 'Seen.');
    b.end(['u1']);
    let now = 0;
    let tasks = 0;
    const clock: PassClock = { now: () => (now += 8), yield: () => ((tasks += 1), Promise.resolve()) }; // each unit fills its task
    const { controller, rows } = await harness(b.events, { clock });
    controller.open();
    await vi.advanceTimersByTimeAsync(0); // the pass of the bar’s opening, which reads and keeps the words
    tasks = 0;
    await search(controller, 'gauge');
    const prompt = rows().find((row) => row.kind === 'user')!;
    const one = matchesIn(paste, 'gauge');
    expect(counted(controller)).toEqual({ total: one.length, current: 1, phase: 'ready' });
    expect(controller.matchesOf(prompt.id).map(({ scope, start, end }) => ({ scope, start, end }))).toEqual(one.map(({ start, end }) => ({ scope: 'pasted:1', start, end })));
    expect(tasks, 'the block’s scan yields between its slices').toBeGreaterThan(10);
  });
});

describe('what a match opens, and what the next one closes (decision 28; acceptance 18, the controller’s half)', () => {
  function twoWorkedTurns() {
    const b = builder();
    worked(b, 'u1', 'Looking for the gauge first.');
    worked(b, 'u2', 'The gauge again, second.');
    return b.events;
  }
  const commentary = (u: string) => text(`c-${u}`);

  it('opens a folded turn and the clips the reveal meets, in order, and closes them innermost first when it goes to the next match', async () => {
    const { controller, log, elements, ui } = await harness(twoWorkedTurns(), {
      reveal: (range, open) => open(`bubble:${range.startContainer.parentElement!.closest(`[${FIND_PART}]`)!.parentElement!.dataset.row}`),
    });
    for (const u of ['u1', 'u2']) {
      const element = drawnScope('text', u === 'u1' ? 'Looking for the gauge first.' : 'The gauge again, second.');
      (element as HTMLElement).dataset.row = commentary(u);
      elements.set(commentary(u), element);
    }
    expect(ui().expandedTurns.size, 'both turns are folded').toBe(0);
    controller.open();
    await search(controller, 'gauge');
    expect(counted(controller), 'the folded commentary is counted').toEqual({ total: 2, current: 1, phase: 'ready' });
    expect(log).toEqual([`jump ${commentary('u1')}`, 'reveal “gauge”', `open bubble:${commentary('u1')}`]);
    expect(ui().expandedTurns.has(turn('u1'))).toBe(true);
    log.length = 0;
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual([`close bubble:${commentary('u1')}`, `toggle turn ${turn('u1')}`, `jump ${commentary('u2')}`, 'reveal “gauge”', `open bubble:${commentary('u2')}`]);
    expect(ui().expandedTurns.has(turn('u1'))).toBe(false);
    expect(ui().expandedTurns.has(turn('u2'))).toBe(true);
  });

  it('leaves open what the reader toggled meanwhile, and after the bar closes, the last match’s folds stay open', async () => {
    const { controller, log, store, ui } = await harness(twoWorkedTurns());
    controller.open();
    await search(controller, 'gauge');
    store.getState().toggleTurn(KEY, turn('u1')); // the reader folds it, then opens it again: it is theirs now
    store.getState().toggleTurn(KEY, turn('u1'));
    log.length = 0;
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(log.filter((line) => line.startsWith('toggle')), 'find does not close the turn the reader opened').toEqual([]);
    expect(ui().expandedTurns.has(turn('u1'))).toBe(true);
    controller.close();
    expect(ui().expandedTurns.has(turn('u2')), 'closing the bar closes nothing').toBe(true);
  });

  it('keeps what the next match needs: two matches in one folded turn open it once', async () => {
    const b = builder();
    worked(b, 'u1', 'One gauge, two gauge.');
    const { controller, log } = await harness(b.events);
    controller.open();
    await search(controller, 'gauge');
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(log.filter((line) => line.startsWith('toggle'))).toEqual([]);
    expect(log.filter((line) => line.startsWith('jump'))).toEqual([`jump ${commentary('u1')}`, `jump ${commentary('u1')}`]);
  });

  it('opens a notice’s line before it goes there, since its words are searched in what the line opens onto, and closes it after', async () => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.emit('user.message', {
      messageUuid: uuid('n1'), content: '<task-notification>…</task-notification>', isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null,
      arrival: [{ class: 'task', taskId: 'bt1', toolUseId: 'tu-bt1', runId: 'run-1', outcome: 'completed', summary: 'Background command "sweep the gauges" completed (exit code 0)', durationMs: null, outputFile: null, detail: null }],
    });
    b.text('m1', 0, 'The sweep is done.');
    b.end([], { origin: 'task-notification' });
    answered(b, 'u2', 'Nothing else to sweep.');
    const { controller, log, disclosures, rows } = await harness(b.events);
    const notice = rows().find((row) => row.kind === 'notice')!;
    controller.open();
    await search(controller, 'sweep');
    expect(counted(controller)).toMatchObject({ total: 3, current: 1 });
    expect(log.slice(0, 2)).toEqual([`open line:${notice.id}`, `jump ${notice.id}`]);
    expect(disclosures.isOpen(`line:${notice.id}`)).toBe(true);
    controller.step(1);
    controller.step(1);
    expect(log).toContain(`close line:${notice.id}`);
    expect(disclosures.isOpen(`line:${notice.id}`)).toBe(false);
    controller.step(1); // the notice again: find opens its line, the reader closes it and opens it again
    disclosures.toggle(`line:${notice.id}`);
    disclosures.toggle(`line:${notice.id}`);
    log.length = 0;
    controller.step(1);
    expect(log.filter((line) => line.startsWith('close')), 'the line is the reader’s now').toEqual([]);
    expect(disclosures.isOpen(`line:${notice.id}`)).toBe(true);
  });

  it('closes a pasted block it opened when the next match, in the same prompt, is not under it (the panel’s scalpel-2#4)', async () => {
    const b = builder();
    b.turn('u1', 'first gauge\n<pasted_content id="0001">\nalpha gauge\n</pasted_content id="0001">\nmid\n<pasted_content id="0002">\nbeta gauge\n</pasted_content id="0002">\nlast gauge');
    b.text('m1', 0, 'Seen.');
    b.end(['u1']);
    const { controller, disclosures, rows } = await harness(b.events);
    const prompt = rows().find((row) => row.kind === 'user')!.id;
    const blocks = () => [1, 2].filter((n) => disclosures.isOpen(`pasted:${prompt}:${n}`));
    controller.open();
    await search(controller, 'gauge');
    expect(counted(controller)).toMatchObject({ total: 4, current: 1 });
    const opened: number[][] = [];
    for (let i = 0; i < 3; i += 1) {
      controller.step(1);
      opened.push(blocks());
    }
    expect(opened, 'the first block, then the second alone, then neither').toEqual([[1], [2], []]);
  });
});

describe('the to-human view’s closed stretches (decision 28, on a master that holds U2b)', () => {
  // Two turns, each a marked commentary with words outside its mark (it heads a stretch), a call and an unmarked answer
  function markedTurns() {
    const b = builder();
    for (const u of ['u1', 'u2']) {
      b.turn(u, `prompt ${u}`);
      b.text(`h-${u}`, 0, `Checking ${u}. <essential>Mind the migration.</essential>`);
      b.toolUse(`t-${u}`, 'Bash', { command: 'ls' }, `h-${u}`, 1);
      b.result(`t-${u}`, 'ok', { structured: BASH_RESULT('ok') });
      b.text(`a-${u}`, 0, `Unmarked answer ${u}.`);
      b.end([u]);
    }
    return b.events;
  }
  const drawn = (store: ReturnType<typeof createTranscriptStore>) => {
    const entry = store.getState().entries[KEY];
    return mirrorRows(entry.rows, entry.state.ui, liveMarkedRowIds(entry.state));
  };

  it('a match a closed stretch holds: the jump opens the stretch, and the next match closes it', async () => {
    const { controller, store, ui, log } = await harness(markedTurns(), { drawn });
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    controller.open();
    await search(controller, 'Unmarked answer');
    expect(counted(controller)).toMatchObject({ total: 2, current: 1 });
    expect(ui().openStretches).toEqual(new Set([text('h-u1')]));
    log.length = 0;
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual([`toggle stretch ${text('h-u1')}`, `jump ${text('a-u2')}`]);
    expect(ui().openStretches).toEqual(new Set([text('h-u2')]));
  });

  it('a view whose top is a closed record line takes its current match from the rows the line folds', async () => {
    const { controller, store, viewFrom } = await harness(markedTurns(), { drawn });
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    const line = drawn(store).find((row) => row.kind === 'record_fold' && row.stretch === text('h-u1'))!;
    viewFrom(line.id);
    controller.open();
    await search(controller, 'Unmarked answer');
    expect(counted(controller), 'the first answer is folded under the line at the top').toMatchObject({ total: 2, current: 1 });
  });

  it('a match in a closed head’s words outside its messages opens the head’s stretch, which the jump does not; one in its message opens nothing', async () => {
    const { controller, store, ui, log } = await harness(markedTurns(), { drawn });
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    controller.open();
    await search(controller, 'migration');
    expect(counted(controller)).toMatchObject({ total: 2, current: 1 });
    expect(ui().openStretches, 'the marked words are in sight in the closed head').toEqual(new Set());
    await search(controller, 'Checking');
    expect(counted(controller)).toMatchObject({ total: 2, current: 1 });
    expect(log.filter((line) => line.startsWith('toggle stretch'))).toEqual([`toggle stretch ${text('h-u1')}`]);
    expect(ui().openStretches).toEqual(new Set([text('h-u1')]));
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ui().openStretches, 'the next match closes it and opens its own').toEqual(new Set([text('h-u2')]));
  });

  it('stepping back to a closed head’s message, whose commentary matches before it: the reveal and the marks take the message’s place in the closed drawing (the confirming review)', async () => {
    const b = builder();
    b.turn('u1', 'prompt u1');
    b.text('h-u1', 0, 'Checking the gauge. <essential>Mind the gauge.</essential>');
    b.toolUse('t-u1', 'Bash', { command: 'ls' }, 'h-u1', 1);
    b.result('t-u1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('a-u1', 0, 'Unmarked answer.');
    b.end(['u1']);
    b.turn('u2', 'the gauge prompt');
    b.text('m-u2', 0, 'Done.');
    b.end(['u2']);
    const { controller, store, ui, log, elements, rows, viewFrom } = await harness(b.events, { drawn });
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    elements.set(text('h-u1'), drawnScope('text', 'Mind the gauge.')); // the closed head, as the list draws it
    const prompt = rows().find((row) => row.kind === 'user' && row.text === 'the gauge prompt')!.id;
    viewFrom(prompt);
    controller.open();
    await search(controller, 'gauge');
    expect(counted(controller)).toMatchObject({ total: 3, current: 3 });
    log.length = 0;
    controller.step(-1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ui().openStretches, 'the message is in sight: the record stays closed').toEqual(new Set());
    expect(log).toContain('reveal “gauge”');
    expect(controller.matchesOf(text('h-u1')).map((match) => [match.current, match.closed])).toEqual([[false, null], [true, 0]]);
  });

  it('a closed head with the words in its message and outside it: the match in its message opens nothing, the other opens the stretch, and no step draws the head (the panel’s scalpel-4#5)', async () => {
    const b = builder();
    b.turn('u1', 'prompt u1');
    b.text('h-u1', 0, '<essential>Mind the gauge.</essential> Checking the gauge.');
    b.toolUse('t-u1', 'Bash', { command: 'ls' }, 'h-u1', 1);
    b.result('t-u1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('a-u1', 0, 'Unmarked answer.');
    b.end(['u1']);
    const { controller, store, ui, log } = await harness(b.events, { drawn });
    store.getState().setToHumanView(KEY, { lane: true, tailMessage: false });
    controller.open();
    await search(controller, 'gauge');
    expect(counted(controller)).toMatchObject({ total: 2, current: 1 });
    expect(log.filter((line) => line.startsWith('toggle stretch')), 'the first match is the message’s, in sight').toEqual([]);
    expect(ui().openStretches).toEqual(new Set());
    reads.mockClear();
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ui().openStretches, 'the second is outside the message').toEqual(new Set([text('h-u1')]));
    controller.step(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(reads, 'a step draws nothing').not.toHaveBeenCalled();
  });
});

describe('while the session streams (decision 29; acceptance 19)', () => {
  function liveSession() {
    const b = builder();
    answered(b, 'u1', 'The gauge reads north.', 'm1');
    answered(b, 'u2', 'Gauge two.', 'm2');
    answered(b, 'u3', 'Nothing here.', 'm3');
    b.turn('u4', 'prompt u4');
    return b;
  }

  it('a row that arrives with a match raises the total within 250 ms and leaves the current match on the same words', async () => {
    const b = liveSession();
    const { controller, fake } = await harness(b.events);
    controller.open();
    await search(controller, 'gauge');
    controller.step(1);
    expect(counted(controller)).toMatchObject({ total: 2, current: 2 });
    const at = b.events.length;
    b.text('m4', 0, 'A third gauge.');
    fake.push(b.events.slice(at));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller)).toMatchObject({ total: 3, current: 2 });
    expect(currentRow(controller, [text('m1'), text('m2'), text('m4')])).toBe(text('m2'));
  });

  it('a text block still streaming is not counted, and is counted when it completes', async () => {
    const b = liveSession();
    const { controller, fake } = await harness(b.events);
    controller.open();
    await search(controller, 'gauge');
    let at = b.events.length;
    b.emit('assistant.block.delta', { apiMessageId: api('m4'), blockIndex: 0, blockType: 'text', textDelta: 'A streaming gauge', thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
    fake.push(b.events.slice(at));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller)).toMatchObject({ total: 2 });
    at = b.events.length;
    b.text('m4', 0, 'A streaming gauge, done.');
    fake.push(b.events.slice(at));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller)).toMatchObject({ total: 3 });
  });

  it('over a stream of batches into one turn, derives that turn alone, once a batch, and draws only the rows that changed', async () => {
    const b = liveSession();
    const { controller, fake } = await harness(b.events);
    controller.open();
    await search(controller, 'gauge');
    for (let batch = 0; batch < 3; batch += 1) {
      const at = b.events.length;
      b.toolUse(`t${batch}`, 'Bash', { command: `echo ${batch}` }, `w${batch}`, 0);
      b.result(`t${batch}`, 'ok', { structured: BASH_RESULT('ok') });
      if (batch === 2) b.text(`n${batch}`, 0, 'One more gauge, drawn once.');
      fake.push(b.events.slice(at)); // the store derives the turn for its own rows here
      const derivations = turnDerivations.count;
      reads.mockClear();
      await vi.advanceTimersByTimeAsync(RECOUNT_MS);
      expect(turnDerivations.count - derivations, `batch ${batch}: find derives the changed turn once`).toBe(1);
      expect(reads, `batch ${batch}: only a new text is drawn`).toHaveBeenCalledTimes(batch === 2 ? 1 : 0);
    }
    expect(counted(controller)).toMatchObject({ total: 3 });
  });

  it('counts a change of a call’s waiting state as a change of its row: its line’s words are what the line draws', async () => {
    const b = liveSession();
    b.toolUse('t1', 'Bash', { command: 'make check' }, 'w1', 0);
    const asked = b.emit('permission.requested', { requestId: request('rp'), toolUseId: tool('t1'), toolName: 'Bash', displayName: 'Bash', input: { command: 'make check' }, description: null, decisionReasonType: null, suggestions: [], blockedPath: null });
    const { controller } = await harness(b.events);
    controller.open();
    await search(controller, 'approval');
    expect(counted(controller), 'no request waits: the line reads its command').toMatchObject({ total: 0 });
    useAttention.getState().applySnapshot([itemFor(asked as RequestEvent, KEY as AppSessionId, { summary: 'Bash: make check' })], TEST_MACHINE);
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller), '“Waiting for approval: make check”').toMatchObject({ total: 1, current: 1 });
    useAttention.getState().applySnapshot([], TEST_MACHINE);
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller)).toMatchObject({ total: 0 });
  });

  it('a first pass interrupted by a yield goes on from the turns it holds, derives none twice, and drops its count when the query changed meanwhile', async () => {
    let held: (() => void) | null = null;
    let now = 0;
    const clock: PassClock = { now: () => (now += 10), yield: () => new Promise<void>((resolve) => (held = resolve)) }; // always late
    const b = liveSession();
    const { controller } = await harness(b.events, { clock });
    const derivations = turnDerivations.count;
    const totals: number[] = [];
    let derivedByCount: number | null = null; // read as the count is shown, before the jump to its match asks the store
    controller.subscribe(() => {
      totals.push(controller.state().total);
      if (controller.state().phase === 'ready') derivedByCount ??= turnDerivations.count - derivations;
    });
    controller.open();
    controller.setQuery('gauge');
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    expect(held, 'the pass yielded after its first unit').not.toBeNull();
    controller.setQuery('north'); // while the yield is held
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    for (let task = 0; task < 200 && controller.state().phase !== 'ready'; task += 1) {
      const release = held as (() => void) | null;
      held = null;
      release?.();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(counted(controller)).toEqual({ total: 1, current: 1, phase: 'ready' });
    expect(totals, 'the first query’s count is never shown').not.toContain(2);
    expect(derivedByCount, 'each of the four turns derived once').toBe(4);
  });

  it('a keystroke stops the old query’s pass at once: its yield released within the quiet shows nothing of it, and its step is not the new query’s', async () => {
    let held: (() => void) | null = null;
    let now = 0;
    const clock: PassClock = { now: () => (now += 10), yield: () => new Promise<void>((resolve) => (held = resolve)) }; // always late
    const { controller, log } = await harness(liveSession().events, { clock });
    const drain = async () => {
      for (let task = 0; task < 200; task += 1) {
        const release = held as (() => void) | null;
        held = null;
        release?.();
        await vi.advanceTimersByTimeAsync(0); // no time passes
      }
    };
    const totals: number[] = [];
    controller.subscribe(() => totals.push(controller.state().total));
    controller.open();
    await drain(); // the open's pass: every turn derived and every row read
    controller.setQuery('north');
    controller.step(-1); // ⇧Enter within the quiet: searched at once, its first count to be the match before the view's
    expect(held, 'the scan yielded after its first unit').not.toBeNull();
    controller.setQuery('gauge');
    await drain();
    expect(totals, 'the old query’s count is never shown').not.toContain(1);
    expect(controller.state()).toMatchObject({ query: 'gauge', phase: 'idle', total: 0 });
    expect(log, 'nor is its match gone to').toEqual([]);
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    await drain();
    expect(counted(controller), 'the new query’s first match is the view’s: the old step is not taken').toEqual({ total: 2, current: 1, phase: 'ready' });
  });

  it('when the current match’s words go, the match after them is current, and find goes there', async () => {
    const session = (second: string) => {
      const b = builder();
      answered(b, 'u1', 'The gauge reads north.', 'm1');
      answered(b, 'u2', second, 'm2');
      answered(b, 'u3', 'Last gauge here.', 'm3');
      return b.events;
    };
    const { controller, fake, log } = await harness(session('A gauge, and another gauge.'));
    controller.open();
    await search(controller, 'gauge');
    controller.step(1);
    expect(counted(controller)).toMatchObject({ total: 4, current: 2 });
    log.length = 0;
    fake.replace(session('A dial, and another dial.'));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(counted(controller)).toMatchObject({ total: 2, current: 2 });
    expect(currentRow(controller, [text('m1'), text('m3')])).toBe(text('m3'));
    expect(log).toEqual([`jump ${text('m3')}`]);
  });

  it('with the bar closed nothing of find runs', async () => {
    const b = liveSession();
    const { controller, fake } = await harness(b.events);
    controller.open();
    await search(controller, 'gauge');
    controller.close();
    const at = b.events.length;
    b.text('m4', 0, 'A gauge while closed.');
    fake.push(b.events.slice(at));
    const derivations = turnDerivations.count;
    reads.mockClear();
    expect(vi.getTimerCount(), 'no timer waits').toBe(0);
    await vi.advanceTimersByTimeAsync(10 * RECOUNT_MS);
    expect(turnDerivations.count).toBe(derivations);
    expect(reads).not.toHaveBeenCalled();
  });
});

// A pager whose pages the test releases one at a time, telling its listeners of each change as lane A's store does
// (`polled`: as a MAWS source's pager does, which no one can listen to)
function testPager({ polled = false } = {}) {
  let view: OlderPagesView = { phase: 'live', more: true, loadingOlder: false, olderFailed: null, source: 0 };
  let asks = 0;
  const heard = new Set<() => void>();
  const set = (next: Partial<OlderPagesView>) => {
    view = { ...view, ...next };
    for (const listener of [...heard]) listener();
  };
  const getState = () => view;
  const subscribe = (listener: () => void) => {
    heard.add(listener);
    return () => void heard.delete(listener);
  };
  const controller: FindPages = {
    key: KEY,
    state: polled ? { getState } : { getState, subscribe },
    loadOlder: () => {
      asks += 1;
      set({ loadingOlder: true, olderFailed: null });
    },
  };
  return {
    controller,
    get asks() {
      return asks;
    },
    landed(more: boolean) {
      set({ loadingOlder: false, more, source: (view.source as number) + 1 });
    },
    // a page whose rows the transcript held already, or none: the pager says only whether more remain
    answered(more: boolean) {
      set({ loadingOlder: false, more });
    },
    failed(error: string) {
      set({ loadingOlder: false, olderFailed: error });
    },
  };
}

describe('earlier messages (decision 33; acceptance 20 and 21)', () => {
  function newest() {
    const b = builder();
    answered(b, 'u5', 'The newest gauge.', 'm5');
    answered(b, 'u6', 'Nothing to see.', 'm6');
    return b.events;
  }
  const quiet = olderPage((b) => answered(b, 'u3', 'Nothing old here.', 'm3'));
  const findings = olderPage((b) => {
    answered(b, 'u1', 'An old gauge.', 'm1');
    answered(b, 'u2', 'Another old gauge.', 'm2');
  });
  // a page lands: its rows go to the store (which hydrates again), then the pager says so
  async function land(fake: ReturnType<typeof testSource>, pager: ReturnType<typeof testPager>, events: SessionEvent[], more: boolean) {
    fake.prepend(events);
    await vi.advanceTimersByTimeAsync(0);
    pager.landed(more);
    await vi.advanceTimersByTimeAsync(PAGE_CHECK_MS);
  }

  it('asks one page after another until the count grows, and the newest of the new matches is the current one', async () => {
    const pager = testPager();
    const { controller, fake } = await harness(newest(), { pages: pager.controller });
    controller.open();
    await search(controller, 'gauge');
    expect(controller.state()).toMatchObject({ total: 1, current: 1, earlier: true, phase: 'ready' });
    controller.searchEarlier();
    expect(controller.state().phase, '“Searching earlier messages…”').toBe('walking');
    expect(pager.asks).toBe(1);
    await land(fake, pager, quiet, true);
    expect(pager.asks, 'the count did not grow: the next page is asked').toBe(2);
    expect(controller.state().phase).toBe('walking');
    await land(fake, pager, findings, true);
    expect(pager.asks).toBe(2);
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 3, current: 2, earlier: true });
    expect(currentRow(controller, [text('m1'), text('m2'), text('m5')])).toBe(text('m2'));
  });

  it('stops at a keystroke, and the page in flight still lands, leaving the current match on its words', async () => {
    const pager = testPager();
    const { controller, fake } = await harness(newest(), { pages: pager.controller });
    controller.open();
    await search(controller, 'gauge');
    controller.searchEarlier();
    controller.setQuery('gauge'); // a keystroke
    expect(controller.state().phase).not.toBe('walking');
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    expect(counted(controller)).toEqual({ total: 1, current: 1, phase: 'ready' });
    await land(fake, pager, findings, false);
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(pager.asks, 'nothing more is asked').toBe(1);
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 3, current: 3, earlier: false });
    expect(currentRow(controller, [text('m1'), text('m2'), text('m5')])).toBe(text('m5'));
  });

  it('closing the bar or a stop ends the walk; the button shows only while older pages remain', async () => {
    const pager = testPager();
    const { controller } = await harness(newest(), { pages: pager.controller });
    controller.open();
    await search(controller, 'gauge');
    controller.searchEarlier();
    controller.stopEarlier();
    expect(controller.state().phase).toBe('ready');
    controller.searchEarlier();
    controller.close();
    expect(controller.state()).toMatchObject({ phase: 'idle', earlier: false });
    const none = await harness(newest());
    none.controller.open();
    await search(none.controller, 'gauge');
    expect(none.controller.state().earlier, 'no pager: nothing older').toBe(false);
  });

  it('a link that is down: find counts and steps through what the store holds, and the walk ends at the pager’s failure, which a pager no one can listen to says at its next look', async () => {
    const pager = testPager({ polled: true });
    const { controller } = await harness(newest(), { pages: pager.controller });
    controller.open();
    await search(controller, 'newest');
    expect(counted(controller)).toEqual({ total: 1, current: 1, phase: 'ready' });
    controller.step(1);
    expect(controller.state().current).toBe(1);
    controller.searchEarlier();
    pager.failed('The machine is unreachable.');
    await vi.advanceTimersByTimeAsync(PAGE_CHECK_MS);
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 1, current: 1, earlier: true });
    expect(pager.asks).toBe(1);
  });

  it('the button follows the pager while the bar is open: a pager that runs out hides it at once', async () => {
    const pager = testPager();
    const { controller } = await harness(newest(), { pages: pager.controller });
    controller.open();
    await search(controller, 'gauge');
    const heard = vi.fn();
    controller.subscribe(heard);
    pager.answered(false); // another view's page was the last
    expect(controller.state().earlier).toBe(false);
    expect(heard).toHaveBeenCalled();
  });

  it('a page that brings nothing new (none, or rows the transcript holds already) asks the next, and the walk ends once none remains', async () => {
    const pager = testPager();
    const { controller } = await harness(newest(), { pages: pager.controller });
    controller.open();
    await search(controller, 'gauge');
    controller.searchEarlier();
    pager.answered(true);
    await vi.advanceTimersByTimeAsync(PAGE_CHECK_MS);
    expect(pager.asks, 'the next page is asked').toBe(2);
    expect(controller.state().phase).toBe('walking');
    pager.answered(false);
    await vi.advanceTimersByTimeAsync(PAGE_CHECK_MS);
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 1, current: 1, earlier: false });
    expect(pager.asks).toBe(2);
  });

  it('a row that streams in during the walk neither ends it nor takes the current match: only the earlier rows count', async () => {
    const pager = testPager();
    const b = builder();
    answered(b, 'u5', 'The newest gauge.', 'm5');
    answered(b, 'u6', 'Nothing to see.', 'm6');
    b.turn('u7', 'prompt u7');
    const { controller, fake } = await harness(b.events, { pages: pager.controller });
    controller.open();
    await search(controller, 'gauge');
    controller.searchEarlier();
    const at = b.events.length;
    b.text('m7', 0, 'A live gauge.');
    fake.push(b.events.slice(at));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(controller.state()).toMatchObject({ phase: 'walking', total: 2, current: 1 });
    await land(fake, pager, quiet, true);
    expect(pager.asks, 'nothing earlier matched: the next page is asked').toBe(2);
    expect(controller.state()).toMatchObject({ phase: 'walking', total: 2, current: 1 });
    await land(fake, pager, findings, true);
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 4, current: 2 });
    expect(currentRow(controller, [text('m1'), text('m2'), text('m5'), text('m7')])).toBe(text('m2'));
  });

  it('a matching last page that lands while a count waits for its own task: the count is taken again over the page, and the walk takes the page’s match (step 1b’s review)', async () => {
    const held: (() => void)[] = [];
    const clock: PassClock = { now: () => 0, yield: () => new Promise<void>((resolve) => held.push(resolve)) }; // never late: only the count's and the jump's yields
    const drain = async () => {
      while (held.length > 0) {
        held.shift()!();
        await vi.advanceTimersByTimeAsync(0);
      }
    };
    const pager = testPager();
    const b = builder();
    answered(b, 'u5', 'The newest gauge.', 'm5');
    answered(b, 'u6', 'Nothing to see.', 'm6');
    b.turn('u7', 'prompt u7');
    const { controller, fake } = await harness(b.events, { pages: pager.controller, clock });
    controller.open();
    await vi.advanceTimersByTimeAsync(0);
    await drain();
    controller.setQuery('gauge');
    await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
    await drain();
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 1, current: 1 });
    controller.searchEarlier();
    // a live row asks for a recount: its pass runs, and its count waits for a task of its own
    const at = b.events.length;
    b.text('m7', 0, 'Nothing live here.');
    fake.push(b.events.slice(at));
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    expect(held, 'the recount’s count waits for its task').toHaveLength(1);
    // the last page lands meanwhile, with two matches
    fake.prepend(findings);
    await vi.advanceTimersByTimeAsync(0);
    pager.landed(false);
    await vi.advanceTimersByTimeAsync(0);
    await drain();
    await vi.advanceTimersByTimeAsync(RECOUNT_MS);
    await drain();
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 3, current: 2, earlier: false });
    expect(currentRow(controller, [text('m1'), text('m2'), text('m5')])).toBe(text('m2'));
  });

  it('a window that starts mid-turn: the page that brings the turn’s start rebuilds its run, and a known match in it is not the page’s (the panel’s scalpel-3#3)', async () => {
    const pager = testPager();
    const b = builder();
    b.turn('u1', 'prompt u1');
    for (const [id, command] of [['t1', 'ls alpha'], ['t2', 'ls gauge'], ['t3', 'ls beta']]) {
      b.toolUse(id, 'Bash', { command }, `w-${id}`, 0);
      b.result(id, 'ok', { structured: BASH_RESULT('ok') });
    }
    b.text('m1', 0, 'Done.');
    b.end(['u1']);
    const cut = b.events.findIndex((event) => (event as unknown as { block?: { id?: string } }).block?.id === 't2'); // the window starts at t2's call
    const { controller, fake, rows } = await harness(b.events.slice(cut), { pages: pager.controller });
    const before = rows().map((row) => row.id);
    controller.open();
    await search(controller, 'gauge');
    expect(counted(controller)).toEqual({ total: 1, current: 1, phase: 'ready' });
    controller.searchEarlier();
    await land(fake, pager, b.events.slice(0, cut), true);
    expect(rows().map((row) => row.id), 'the page renamed the window’s first rows').not.toEqual(expect.arrayContaining(before));
    expect(pager.asks, 'nothing the page brought matched: the next page is asked').toBe(2);
    expect(controller.state()).toMatchObject({ phase: 'walking', total: 1, current: 1 });
  });
});
