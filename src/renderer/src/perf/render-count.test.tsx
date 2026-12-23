// The render-count gate (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M2; DL-4; Interfaces §D): the
// whole app mounted over the real stores and a stand-in for main (test/support/render-count.tsx), three sessions
// streaming synthetic batches, and each surface's React commits over 100 batches held to its ceiling in
// test/support/render-budget.ts. Commits are counted, not timed, so the gate asserts exactly what this head does and
// fails on any increase. Run only under the React Compiler (the `renderer-compiled` project), as production runs it.
//
// The scene, A's space: one pane with A's chat in front and B's, a guest, behind it, the project's channel in a second pane, C with no
// tab and the newest of the project. The side column holds the Files tool for A, the owner's load; the session cards
// draw only while the attended session has no tool beside it (`cardColumnShown`), so they are read in a second pass
// with the tool closed, and every other surface in the first.
//
// Determinism: the clock is fake from before the app mounts and moves one 16 ms frame per batch, so every timer, debounce
// and ticking label runs at the same point of every run; everything that loads for real (the transcript's chunk, the
// highlighter's grammars, the first stream's work) has loaded before the first counted batch.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { Profiler } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import { collectCounts } from '@shared/perf/counters';
import { at } from '../../../../test/support/machine';
import { BATCHES, CLIENT_READINGS, RENDER_BUDGET, RENDER_CASES, RETURN_BUDGET, RETURN_CASES, SURFACES, type Ceiling, type Reading, type RenderCase, type Surface } from '../../../../test/support/render-budget';
import { CHANNEL_PROJECT, REORDERED, nextAppend, nextBatches, PROJECT, sceneMain, SESSIONS, streamedText, streamingRowId, commitEnded, markStep, takeAttributed, type AttributedCommit, takeCommitLog, takeCommits, takeRenders, type SceneMain, type Sent } from '../../../../test/support/render-count';
import { panelHost } from '../panel/host';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { ipcSource } from '../transcript/source/ipc';
import { revealProject } from '../sidebar/reveal';
import { useLayout } from '../stores/layout';
import { showing } from '../test-support/spaces';
import { TERMINAL_TOKEN_NAMES } from '../terminal/theme';
import { chunksSettled } from '../transcript/lazy';
import { code } from '../transcript/view/markdown/plugins';

// Each surface's component, in a commit-counting Profiler wherever the app renders it.
vi.mock('../sidebar/Sidebar', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../sidebar/Sidebar')>();
  return { ...module, Sidebar: profiled('sidebar', module.Sidebar) };
});
// The sidebar's rows, each render counted by its row (perf-under-load M7, review round 1): an append renders its own
// session's row alone, never the list's rows nor a sibling's, which the whole sidebar's count cannot tell apart.
vi.mock('../sidebar/SessionRow', async (original) => {
  const { counted } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../sidebar/SessionRow')>();
  return { ...module, SessionRow: counted(module.SessionRow, ({ id }) => `session row ${id}`) };
});
vi.mock('../sidebar/ProjectRow', async (original) => {
  const { counted } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../sidebar/ProjectRow')>();
  return {
    ...module,
    ProjectRow: counted(module.ProjectRow, ({ entry }) => `project row ${entry.key}`),
  };
});
vi.mock('../sidebar/RowList', async (original) => {
  const { counted } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../sidebar/RowList')>();
  return { ...module, Heading: counted(module.Heading, ({ id }) => `list row ${id}`), WordRow: counted(module.WordRow, ({ id }) => `list row ${id}`) };
});
// perf-under-load M5a (board 951): each transcript row's commits by its kind and id, and the follow control's (the
// transcript's "Jump to latest", drawn while the reader is away from the end), so case A's transcript can be held to its
// target in words (the streaming row and the follow control), which the whole surface's count cannot tell apart.
vi.mock('../transcript/view/rows/Row', async (original) => {
  const { profiledBy } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../transcript/view/rows/Row')>();
  return { ...module, RowView: profiledBy(module.RowView, ({ row }) => `row ${row.kind} ${row.id}`) };
});
vi.mock('../ui/glyph', async (original) => {
  const { profiledBy } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../ui/glyph')>();
  return { ...module, NamedGlyph: profiledBy(module.NamedGlyph, ({ label }) => (label === 'Jump to latest' ? 'follow control' : null)) }; // FOLLOW_CONTROL
});
vi.mock('../main/TabStrip', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../main/TabStrip')>();
  return { ...module, TabStrip: profiled('tabs', module.TabStrip) };
});
vi.mock('../transcript/lazy', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../transcript/lazy')>();
  return { ...module, TranscriptSlot: profiled('transcript', module.TranscriptSlot) };
});
vi.mock('../composer/Composer', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../composer/Composer')>();
  return { ...module, Composer: profiled('composer', module.Composer) };
});
vi.mock('../channel/ChannelView', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../channel/ChannelView')>();
  return { ...module, ChannelView: profiled('channel', module.ChannelView) };
});
vi.mock('../panel/summary/Summary', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../panel/summary/Summary')>();
  return { ...module, FloatingSummary: profiled('cards', module.FloatingSummary) };
});
// each card's commits by its name, so the column's few can be held to the one leaf that may draw (the working clock)
vi.mock('../panel/summary/CardBoundary', async (original) => {
  const { profiledBy } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../panel/summary/CardBoundary')>();
  return { ...module, CardBoundary: profiledBy(module.CardBoundary, ({ name }) => `card ${name}`) };
});
vi.mock('../panel/PanelRegion', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../panel/PanelRegion')>();
  return { ...module, PanelRegion: profiled('panel', module.PanelRegion) };
});

const ROOT = join(__dirname, '../../../..');
const FOLLOW_CONTROL = 'follow control'; // the name the glyph's mock counts the transcript's "Jump to latest" under
const FRAME_MS = 16; // one batch a frame, as the engine host flushes a streaming session
// Where the readings are written when asked (`MAWS_RENDER_COUNTS=<file>`), for a milestone lowering its ceilings.
const READINGS_OUT = process.env.MAWS_RENDER_COUNTS;

// A real turn of the event loop, for what no fake clock drives (module loading, the highlighter's grammars).
const realTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
async function pass(ms: number): Promise<void> {
  // a frame per act, so React commits each frame's work as a browser would rather than batching a second of it
  for (let t = 0; t < ms; t += FRAME_MS)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FRAME_MS);
      await realTurn();
    });
}

// Every grammar the synthetic answers fence (synth-transcript.ts's LANGUAGES), loaded into the transcript's one
// highlighter, so no highlight waits on a load inside a counted case.
async function loadGrammars(): Promise<void> {
  const themes = code.getThemes();
  await Promise.all(['ts', 'py', 'json', 'sh'].map((language) => new Promise<void>((resolve) => void (code.highlight({ code: language, language, themes }, () => resolve()) && resolve()))));
}

const sessionTab = (id: string): TabRef => ({ id: `session:${at(id)}`, kind: 'session', appSessionId: at(id) as AppSessionId, pinned: false });
const channelTab: TabRef = { id: `channel:${CHANNEL_PROJECT}`, kind: 'channel', project: CHANNEL_PROJECT, pinned: false };

// The document hidden, as a minimized window's is, and shown again.
function setHidden(hidden: boolean): void {
  if (hidden) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  } else {
    delete (document as { visibilityState?: unknown }).visibilityState;
    delete (document as { hidden?: unknown }).hidden;
  }
  document.dispatchEvent(new Event('visibilitychange'));
}

// One case, in four steps: its state set and settled; 100 frames a frame apart, then a bounded tail of the clock with
// the state still in force, each surface's commits and the client's work on `session.eventBatch` read over both; the
// case's own proof that it ran the workload it names; and, for a covered or hidden case, the state undone and the
// return read apart. A case whose workload did not happen is void (`invalid`), whatever its counts.
type Pass = 'panel' | 'cards';
type Readings = Partial<Record<Reading, number>>;
interface CaseRun {
  readings: Readings;
  rows: Record<string, number>; // each sidebar row's renders (`counted`) and transcript row's commits (`profiledBy`) over the window
  attributed: AttributedCommit[]; // the window's commits, each with its step and the rows it drew
  ticks: string[]; // the window's steps in which the clock crossed a whole second, in order
  returned: ReturnPhases | null; // the commits of the return from covered or hidden, by phase
  drew: string[]; // on that return, each commit that drew a card: its phase and the cards
  caughtUp: string[]; // what the return left behind, for covered or hidden
  invalid: string[];
}
const TAIL_MS = 1_000; // what the last frames set off, drained while the case's state holds

// Review round 2 (board 951): the return from covered or hidden, read in phases so each commit has one cause.
// `shown`: the commit that undoes the case's state, which must draw the latest state (the catch-up). `answers`: what
// resolves with the clock still (the code highlighter's answer to the catch-up's new fence). `settle`: the clock run to
// just before the next whole second. `tick`: across that second (the turn clock's one tick). `rest`: to the end of the
// second after the return.
type Commits = Partial<Record<Surface, number>>;
interface ReturnPhases { catchUp: Commits; measure: Commits; answers: Commits; settle: Commits; tick: Commits; rest: Commits }
async function advance(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= FRAME_MS)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(FRAME_MS, left));
      await realTurn();
    });
}
async function returnPhases(undo: () => void, current: () => string[]): Promise<{ phases: ReturnPhases; stale: string[]; drew: string[] }> {
  takeCommits();
  takeCommitLog();
  takeAttributed();
  markStep('shown again');
  act(undo);
  takeCommits();
  // the first commit of the return is the catch-up; any after it in the same task are layout's (a list measuring the
  // rows the catch-up drew, an anchored menu measuring its anchor)
  const [catchUp = {}, ...measured] = takeCommitLog();
  const measure: Commits = {};
  for (const commit of measured) for (const [surface, n] of Object.entries(commit)) measure[surface as Surface] = (measure[surface as Surface] ?? 0) + n!;
  const stale = current(); // read once the return's task is done, nothing run since
  markStep('answers');
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await realTurn();
  });
  const answers = takeCommits();
  markStep('later');
  const toSecond = 1_000 - (Date.now() % 1_000);
  await advance(toSecond - 2);
  const settle = takeCommits();
  await advance(4);
  const tick = takeCommits();
  await advance(TAIL_MS - toSecond - 2);
  const rest = takeCommits();
  markStep('');
  return { phases: { catchUp, measure, answers, settle, tick, rest }, stale, drew: takeAttributed().flatMap(cardsOf) };
}

// a commit of the cards, in words: its step and the cards it drew
const cardsOf = ({ step, surfaces, names }: AttributedCommit): string[] => {
  const cards = names.filter((n) => n.startsWith('card '));
  return (surfaces.cards ?? 0) === 0 && cards.length === 0 ? [] : [`${step}: ${cards.join(', ') || 'the column itself'}`];
};

const A_KEY = () => ipcSource(at(SESSIONS.a) as AppSessionId).key!;
const alnum = (text: string) => text.replace(/[^A-Za-z0-9]/g, '');
// A's stream as the store applied it: the latest event time it holds is the last delta's
const storeAt = () => useTranscriptStore.getState().entries[A_KEY()]?.clock?.at ?? null;
// and as the pane draws it: the end of the streamed text in A's transcript, letters and digits alone (markdown's marks
// are drawn as structure, not as text)
const paneShows = () => alnum(document.querySelector('[data-region="main"] [data-transcript-scroller]')?.textContent ?? '').includes(alnum(streamedText(SESSIONS.a)).slice(-16));

// The last seq main's journal answers for a session (its id as the bridge carries it), as a re-reading source asks it.
async function journalSeq(main: SceneMain, id: string): Promise<number> {
  const answer = (await main.bridge.invoke('session.events', { appSessionId: id } as never)) as unknown as { value: { lastSeq: number } };
  return answer.value.lastSeq;
}

const stateHolds = (name: RenderCase): boolean =>
  name === 'A, covered' ? useLayout.getState().destination?.kind === 'projects' : name === 'A, hidden' ? document.hidden : true;

async function runCase(main: SceneMain, name: RenderCase, passOf: Pass): Promise<CaseRun> {
  const invalid: string[] = [];
  if (name === 'A, covered') act(() => useLayout.getState().openDestination({ kind: 'projects' }));
  if (name === 'A, hidden') act(() => setHidden(true));
  await pass(1_000);
  invalid.push(...unmounted(passOf).map((surface) => `${surface} not mounted at the window's start`));
  const frames: Sent[][] =
    name === 'C' ? Array.from({ length: BATCHES }, () => [{ name: 'session.changed', payload: nextAppend() }])
    : main.frames(name === 'B' ? SESSIONS.b : SESSIONS.a, BATCHES, { shell: name !== 'B', missed: name === 'A, hidden', structural: name === 'A, covered' || name === 'A, hidden' }); // B stays deltas alone, M3's case
  // the last append a frame carries: C's case's own, and the hidden case's (it carries one a frame beside A's stream)
  const appendOf = (frame: Sent[]) => (frame.find((sent) => sent.name === 'session.changed')?.payload as { record: { updatedAt: string } } | undefined)?.record.updatedAt ?? null;
  const last = appendOf(frames.at(-1)!);
  const lastAt = name === 'C' ? null : Date.parse((frames.at(-1)![0].payload as { events: { at: string }[] }).events.at(-1)!.at);
  // main's journal holds what it has delivered, never a frame still to come: a re-read mid-window must not catch up
  if (name !== 'C') {
    const first = (frames[0][0].payload as { events: { seq: number }[] }).events[0].seq;
    if ((await journalSeq(main, name === 'B' ? SESSIONS.b : SESSIONS.a)) >= first) invalid.push("main's journal holds the window's frames before they are sent");
  }
  takeCommits();
  takeRenders();
  const stop = collectCounts();
  let heard = 0; // the batches main sent that reached a listener, before any filtering the page does
  let held = true;
  // perf-under-load M5a, review round 1: each step named, and whether the clock crosses a whole second in it (a tick)
  const ticks: string[] = [];
  const stepOf = (label: string) => {
    const tick = Math.floor((Date.now() + FRAME_MS) / 1_000) !== Math.floor(Date.now() / 1_000);
    const step = `${label}${tick ? ' tick' : ''}`;
    if (tick) ticks.push(step);
    markStep(step);
  };
  takeAttributed();
  for (const [i, frame] of frames.entries()) {
    stepOf(`frame ${i}`);
    await act(async () => {
      for (const { name: event, payload } of frame) {
        const listeners = main.send(event, payload);
        if (listeners === 0) invalid.push(`${event} reached no listener`);
        else if (event === 'session.eventBatch') heard += 1;
      }
      await vi.advanceTimersByTimeAsync(FRAME_MS);
    });
    held &&= stateHolds(name);
  }
  for (let t = 0; t < TAIL_MS; t += FRAME_MS) {
    stepOf(`tail ${t}`);
    await act(async () => void (await vi.advanceTimersByTimeAsync(FRAME_MS)));
    held &&= stateHolds(name);
  }
  markStep('');
  const attributed = takeAttributed();
  const commits = takeCommits();
  const rows = takeRenders();
  const counts = stop();
  if (!held) invalid.push(`the case's state (${name}) did not hold through the window`);
  invalid.push(...unmounted(passOf).map((surface) => `${surface} not mounted at the window's end`));
  // the client's readings exist only where the probe counted the batches' arrival; absent, they are missing, never 0
  const probed = name !== 'C' && counts['ipc.in.session.eventBatch'] !== undefined;
  const client = probed ? Object.fromEntries(CLIENT_READINGS.map((reading) => [reading, counts[`${reading}.session.eventBatch`]?.n ?? 0])) : {};
  if (name === 'B' && heard !== BATCHES) invalid.push(`B's batches reached the page ${heard} times, not ${BATCHES}`);
  if (last !== null && useSessions.getState().records.get(at(SESSIONS.c) as AppSessionId)?.updatedAt !== last) invalid.push(`C's last append (${last}) is not its record's`);
  if (name === 'A, hidden' && useSessions.getState().digests.get(at(SESSIONS.a) as AppSessionId)?.activity !== `Writing part ${BATCHES}`) invalid.push("A's last digest change is not its digest's");
  const reorderedAt = Date.parse(useSessions.getState().records.get(at(REORDERED) as AppSessionId)?.updatedAt ?? '');
  const aAt = Date.parse(useSessions.getState().records.get(at(SESSIONS.a) as AppSessionId)?.updatedAt ?? '');
  if (name === 'A, hidden' && !(reorderedAt > aAt)) invalid.push(`the reordered session (${reorderedAt}) did not move past A (${aAt})`);
  if (name !== 'B' && name !== 'C' && heard !== BATCHES) invalid.push(`A's batches reached the page ${heard} times, not ${BATCHES}`);
  if (name !== 'B' && name !== 'C' && storeAt() !== lastAt) invalid.push(`A's store holds events to ${storeAt()}, not its last delta's ${lastAt}`);
  if (name === 'A' && !paneShows()) invalid.push("A's pane does not draw the end of its answer");
  let returned: CaseRun['returned'] = null;
  let drew: string[] = [];
  const caughtUp: string[] = [];
  if (name === 'A, covered' || name === 'A, hidden') {
    const undo = name === 'A, covered' ? () => useLayout.getState().closeDestination() : () => setHidden(false);
    const back = await returnPhases(undo, () => {
      const stale: string[] = [];
      if (storeAt() !== lastAt) stale.push(`A's store holds events to ${storeAt()}, not its last delta's ${lastAt}`);
      if (!paneShows()) stale.push("A's pane does not draw the end of its answer");
      const shape = main.lastStructural()!;
      const pane = document.querySelector('[data-region="main"] [data-transcript-scroller]')?.textContent ?? '';
      if (!pane.includes(shape.text)) stale.push("A's pane does not draw the block that completed while away");
      if (document.querySelector(`[data-region="main"] [data-row-id*="${shape.toolRow}"]`) === null) stale.push("A's pane does not draw the tool row added while away");
      const composer = document.querySelector(`[data-region="main"] [data-composer="${at(SESSIONS.a)}"]`)?.textContent ?? '';
      if (!composer.includes(shape.queued)) stale.push("A's composer does not draw the message queued while away");
      return stale;
    });
    returned = back.phases;
    drew = back.drew;
    caughtUp.push(...back.stale);
  }
  await pass(1_000);
  return { readings: { ...commits, ...client }, rows, attributed, ticks, returned, drew, caughtUp, invalid };
}

// What each pass has on screen, so a pass that counted an unmounted surface cannot read as quiet.
const mounted = (selector: string) => document.querySelector(selector) !== null;
function sceneFacts() {
  return {
    sidebarRowC: [...document.querySelectorAll('[data-region="sidebar"] *')].some((element) => element.textContent === 'Session c'),
    tabs: document.querySelectorAll('[data-chrome-tabs] [role="tab"]').length,
    transcriptRows: document.querySelectorAll(`[data-region="main"] [data-transcript-scroller] [data-index]`).length,
    composer: mounted(`[data-composer="${at(SESSIONS.a)}"]`),
    channelEntries: document.querySelectorAll(`[data-channel="${CHANNEL_PROJECT}"] [data-channel-entry]`).length,
    filesTree: mounted('[data-region="panel"] [role="tree"]'),
    cards: mounted('[data-region="cards"]'),
  };
}
const facts: Record<string, ReturnType<typeof sceneFacts>> = {};
// The surfaces a pass counts that are not mounted now.
function unmounted(passOf: Pass): string[] {
  const now = sceneFacts();
  const missing: [boolean, string][] = [
    [now.sidebarRowC, 'sidebar'], [now.tabs === 3, 'tabs'], [now.transcriptRows > 0, 'transcript'], [now.composer, 'composer'],
    [now.channelEntries > 0, 'channel'], [passOf === 'panel' ? now.filesTree : now.cards, passOf === 'panel' ? 'panel' : 'cards'],
  ];
  return missing.flatMap(([present, surface]) => (present ? [] : [surface]));
}

// The sidebar's rows among the counted names (`session row`, `project row`, `list row`); the transcript's
// rows are `row <kind> <row id>`, and the follow control is `follow control`.
const SIDEBAR_ROW = /^(session row|project row|list row) /;
const sidebarRows = (rows: Record<string, number>) => Object.fromEntries(Object.entries(rows).filter(([name]) => SIDEBAR_ROW.test(name)));
// A's streamed answer's row: its block's text row (`text:<api message id>:<block index>`)
const STREAMING_ROW_ID = streamingRowId(SESSIONS.a);

const runs = new Map<RenderCase, CaseRun>();
const cardRuns = new Map<RenderCase, CaseRun>(); // the second pass, the cards' own
let main: SceneMain;
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;

beforeAll(async () => {
  // happy-dom lays nothing out: a viewport for the transcript's scroller and a height per row, so the list mounts rows
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
  (window as unknown as { happyDOM: { setWindowSize(size: { width: number; height: number }): void } }).happyDOM.setWindowSize({ width: 1728, height: 1080 });
  // nor reads the app's stylesheets: the terminal's tokens, which its registry reads whenever the theme is set (any value)
  for (const name of TERMINAL_TOKEN_NAMES) document.documentElement.style.setProperty(name, 'fixture');
  await Promise.all([chunksSettled, loadGrammars()]);
  vi.useFakeTimers({ now: Date.parse('2026-09-28T10:30:00.000Z'), toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'performance'] });
  main = sceneMain(ROOT);
  window.maws = main.bridge;
  const { App } = await import('../App');
  await act(async () => void render(<Profiler id="app" onRender={commitEnded}><App /></Profiler>));
  await pass(200);
  act(() => useLayout.setState(showing({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [sessionTab(SESSIONS.a), sessionTab(SESSIONS.b)], activeTabId: sessionTab(SESSIONS.a).id }, { tabs: [channelTab], activeTabId: channelTab.id }] })));
  act(() => revealProject(at(PROJECT)));
  let files = '';
  act(() => void (files = panelHost.addTool('files', { appSessionId: at(SESSIONS.a) as AppSessionId })));
  await pass(1_000);
  // A's stream begins before the first case, so what a first stream starts has started
  for (const batch of nextBatches(SESSIONS.a, 150)) {
    await act(async () => main.send('session.eventBatch', batch));
    await pass(FRAME_MS);
  }
  await pass(2_000);
  // the first pass reads every surface but the cards, the second (the tool closed) the cards alone
  facts.panel = sceneFacts();
  for (const name of RENDER_CASES) {
    const run = await runCase(main, name, 'panel');
    delete run.readings.cards;
    if (run.returned) for (const commits of Object.values(run.returned)) delete commits.cards;
    runs.set(name, run);
  }
  await act(async () => void (await panelHost.closeTab(files)));
  await pass(1_000);
  // the hidden case left A's activity changed: published as its stream has it, so the cards' cases start from what they send
  for (const frame of main.frames(SESSIONS.a, 10, { shell: true })) {
    await act(async () => void frame.forEach(({ name, payload }) => main.send(name, payload)));
    await pass(FRAME_MS);
  }
  await pass(1_000);
  facts.cards = sceneFacts();
  for (const name of RENDER_CASES) {
    const run = await runCase(main, name, 'cards');
    cardRuns.set(name, run);
    const first = runs.get(name)!;
    runs.set(name, {
      readings: { ...first.readings, cards: run.readings.cards },
      rows: first.rows,
      attributed: first.attributed,
      ticks: first.ticks,
      drew: run.drew,
      returned: first.returned && (Object.fromEntries(Object.entries(first.returned).map(([phase, commits]) => [phase, { ...commits, cards: run.returned![phase as keyof ReturnPhases].cards }])) as unknown as ReturnPhases),
      caughtUp: [...first.caughtUp, ...run.caughtUp.map((why) => `(cards pass) ${why}`)],
      invalid: [...first.invalid, ...run.invalid.map((why) => `(cards pass) ${why}`)],
    });
  }
  if (READINGS_OUT) writeFileSync(READINGS_OUT, `${JSON.stringify(Object.fromEntries(runs), null, 2)}\n`);
}, 600_000);

afterAll(async () => {
  cleanup();
  await pass(100);
  vi.useRealTimers();
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
  for (const name of TERMINAL_TOKEN_NAMES) document.documentElement.style.removeProperty(name);
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the render budget (perf-under-load M2)', () => {
  it('mounts every surface it counts, over a main that answers every command the page asks', () => {
    // a command left unanswered here is refused, and a surface that reads it would be counted in a state no person sees
    expect(Object.fromEntries(main.unanswered), 'commands to answer in test/support/render-count.tsx').toEqual({});
    // the first pass mounts every surface but the cards, the second (the tool closed) the cards
    const shown = { sidebarRowC: true, tabs: 3, composer: true };
    expect(facts.panel).toMatchObject({ ...shown, filesTree: true, cards: false });
    expect(facts.cards).toMatchObject({ ...shown, filesTree: false, cards: true });
    for (const pass of [facts.panel, facts.cards]) {
      expect(pass.transcriptRows).toBeGreaterThan(0);
      expect(pass.channelEntries).toBeGreaterThan(0);
    }
  });

  it('names every surface in every case, and the client readings where Interfaces §D asks for them', () => {
    for (const name of RENDER_CASES) expect(Object.keys(RENDER_BUDGET[name]).filter((reading) => SURFACES.includes(reading as Surface)).sort(), name).toEqual([...SURFACES].sort());
    expect(Object.keys(RENDER_BUDGET.B).filter((reading) => !SURFACES.includes(reading as Surface)).sort()).toEqual([...CLIENT_READINGS].sort());
    expect(Object.keys(RETURN_BUDGET.catchUp).sort()).toEqual([...SURFACES].sort());
  });

  // A reading the case did not produce fails as surely as one over its ceiling; an exact one, as surely as one off its count.
  const over = (read: Partial<Record<string, number>>, budget: Partial<Record<string, Ceiling>>): string[] =>
    Object.entries(budget).flatMap(([reading, ceiling]) => {
      if (!('max' in ceiling!)) return [];
      const value = read[reading];
      if (value === undefined) return [`${reading}: no reading`];
      if (ceiling.exact) return value !== ceiling.max ? [`${reading}: ${value}, not exactly ${ceiling.max} (read at ${ceiling.since})`] : [];
      return value > ceiling.max ? [`${reading}: ${value} over its ceiling ${ceiling.max} (read at ${ceiling.since})`] : [];
    });

  for (const name of RENDER_CASES)
    it(`case ${name}: ran its workload, and no surface commits more than its ceiling over ${BATCHES} frames and the tail`, () => {
      const run = runs.get(name)!;
      expect(run.invalid, 'the case did not run its workload').toEqual([]);
      expect(over(run.readings, RENDER_BUDGET[name])).toEqual([]);
    });

  // perf-under-load M7, review round 1 (board 951): the sidebar's rows by name, apart from the whole surface's count
  it('case C: each append renders its own session’s row once, and no project row, list row or sibling row', () => {
    expect(sidebarRows(runs.get('C')!.rows)).toEqual({ [`session row ${at(SESSIONS.c)}`]: BATCHES });
  });
  it('case A, hidden: no sidebar row renders, though C appends, A’s digest changes and a session moves up the order', () => {
    expect(sidebarRows(runs.get('A, hidden')!.rows)).toEqual({});
  });
  // perf-under-load M5a (board 951; review round 1): a delta draws the streaming row and no other row of the transcript
  // (Interfaces §D, case A's target in words). Every transcript commit of the window is attributed: it draws the streaming
  // row, or the follow control, or the open turn's line in a step where the clock crossed a whole second (its duration
  // ticks then, as with nothing streaming); and that line draws in each such step and in no other.
  it('case A: each transcript commit draws the streaming row, the follow control, or the open turn’s line at a clock tick', () => {
    const { attributed, ticks } = runs.get('A')!;
    const streaming = `row assistant_text ${STREAMING_ROW_ID}`;
    // the open turn's line: the divider of the streaming row's turn
    const rows = useTranscriptStore.getState().entries[A_KEY()]!.rows;
    const turn = rows.find((row) => row.id === STREAMING_ROW_ID)!.turnId;
    const line = `row divider ${rows.find((row) => row.kind === 'divider' && row.turnId === turn)!.id}`;
    const transcript = attributed.filter((commit) => (commit.surfaces.transcript ?? 0) > 0);
    const unexplained = transcript.filter((commit) => !commit.names.includes(streaming) && !commit.names.includes(FOLLOW_CONTROL) && !(commit.step.endsWith(' tick') && commit.names.includes(line)));
    expect(unexplained.map((commit) => `${commit.step}: ${commit.names.join(', ') || 'no row'}`)).toEqual([]);
    const otherRows = transcript.flatMap((commit) => commit.names.filter((n) => n.startsWith('row ') && n !== streaming && n !== line));
    expect(otherRows, 'rows a delta drew besides the streaming one').toEqual([]);
    // the line draws once in each step where the clock crossed a whole second, and in no other step
    expect(attributed.filter((commit) => commit.names.includes(line)).map((commit) => commit.step), 'the open turn’s line, by step').toEqual(ticks);
    expect(transcript.filter((commit) => commit.names.includes(streaming)).length).toBeGreaterThanOrEqual(BATCHES);
  });

  // The right sidebar (2026-12-23): while the session in front works, the cards draw its clock and nothing else. The clock
  // is one leaf of the Now card; it draws once in each step where the clock crossed a whole second, and in no other.
  for (const name of ['A', 'B', 'C'] as const)
    it(`case ${name}: the cards draw the working session’s clock, once at each whole second, and nothing else`, () => {
      const { attributed, ticks } = cardRuns.get(name)!;
      expect(attributed.flatMap(cardsOf)).toEqual(ticks.map((step) => `${step}: card Now`));
    });

  for (const name of RETURN_CASES)
    it(`return from ${name}: one catch-up commit draws A current; then only layout's measure, the highlighter's answer and one clock tick`, () => {
      const run = runs.get(name)!;
      expect(run.caughtUp, 'A is not current at the first commit after the return').toEqual([]);
      const { catchUp, measure, answers, settle, tick, rest } = run.returned!;
      const over = (phase: Commits, bound: Partial<Record<Surface, number>>, label: string) =>
        SURFACES.flatMap((surface) => ((phase[surface] ?? 0) > (bound[surface] ?? 0) ? [`${label}: ${surface} ${phase[surface]}, more than ${bound[surface] ?? 0}`] : []));
      expect([
        ...over(catchUp, RETURN_BUDGET.catchUp, 'catch-up'),
        ...RETURN_BUDGET.exactCatchUp.flatMap((surface) => ((catchUp[surface] ?? 0) !== 1 ? [`catch-up: ${surface} ${catchUp[surface] ?? 0}, not exactly 1`] : [])),
        ...over(measure, RETURN_BUDGET.measure, 'layout'),
        ...over(answers, RETURN_BUDGET.highlight, 'highlighter'),
        ...over(settle, {}, 'before the second'),
        ...over(tick, RETURN_BUDGET.clockTick, 'clock tick'),
        ...over(rest, {}, 'after the tick'),
      ], `the cards drew at: ${run.drew.join('; ')}`).toEqual([]);
    });
});
