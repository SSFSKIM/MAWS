// The render-count gate (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M2; DL-4; Interfaces §D): the
// whole app mounted over the real stores and a stand-in for main (test/support/render-count.tsx), three sessions
// streaming synthetic batches, and each surface's React commits over 100 batches held to its ceiling in
// test/support/render-budget.ts. Commits are counted, not timed, so the gate asserts exactly what this head does and
// fails on any increase. Run only under the React Compiler (the `renderer-compiled` project), as production runs it.
//
// The scene: one pane with session A's tab in front and B's behind it, the project's channel in a second pane, C with no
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
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import { collectCounts } from '@shared/perf/counters';
import { at } from '../../../../test/support/machine';
import { BATCHES, CLIENT_READINGS, RENDER_BUDGET, RENDER_CASES, SURFACES, type Reading, type RenderCase, type Surface } from '../../../../test/support/render-budget';
import { CHANNEL_PROJECT, nextAppend, nextBatches, PROJECT, sceneMain, SESSIONS, takeCommits, type SceneMain } from '../../../../test/support/render-count';
import { panelHost } from '../panel/host';
import { revealProject } from '../sidebar/reveal';
import { useLayout } from '../stores/layout';
import { TERMINAL_TOKEN_NAMES } from '../terminal/theme';
import { chunksSettled } from '../transcript/lazy';
import { code } from '../transcript/view/markdown/plugins';

// Each surface's component, in a commit-counting Profiler wherever the app renders it.
vi.mock('../sidebar/Sidebar', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../sidebar/Sidebar')>();
  return { ...module, Sidebar: profiled('sidebar', module.Sidebar) };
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
vi.mock('../panel/PanelRegion', async (original) => {
  const { profiled } = await import('../../../../test/support/render-count');
  const module = await original<typeof import('../panel/PanelRegion')>();
  return { ...module, PanelRegion: profiled('panel', module.PanelRegion) };
});

const ROOT = join(__dirname, '../../../..');
const FRAME_MS = 16; // one batch a frame, as the engine host flushes a streaming session
// Where the readings are written when asked (`MAWS_RENDER_COUNTS=<file>`), for a milestone lowering its ceilings.
const READINGS_OUT = process.env.MAWS_RENDER_COUNTS;

// A real turn of the event loop, for what no fake clock drives (module loading, the highlighter's grammars).
const realTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
async function pass(ms: number): Promise<void> {
  await act(async () => {
    for (let t = 0; t < ms; t += FRAME_MS) {
      await vi.advanceTimersByTimeAsync(FRAME_MS);
      await realTurn();
    }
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

// One case: its state set and settled, then 100 batches a frame apart, each surface's commits and the client's work on
// `session.eventBatch` read over them, and the state undone.
type Readings = Partial<Record<Reading, number>>;
async function runCase(main: SceneMain, name: RenderCase): Promise<Readings> {
  if (name === 'A, covered') act(() => useLayout.getState().openDestination({ kind: 'projects' }));
  if (name === 'A, hidden') act(() => setHidden(true));
  await pass(1_000);
  takeCommits();
  const stop = collectCounts();
  const deliver = async (event: string, payload: unknown) => {
    await act(async () => {
      main.send(event, payload);
      await vi.advanceTimersByTimeAsync(FRAME_MS);
    });
  };
  if (name === 'C') for (let i = 0; i < BATCHES; i += 1) await deliver('session.changed', nextAppend());
  else for (const batch of nextBatches(name === 'B' ? SESSIONS.b : SESSIONS.a, BATCHES)) await deliver('session.eventBatch', batch);
  const commits = takeCommits();
  const counts = stop();
  const client = Object.fromEntries(CLIENT_READINGS.map((reading) => [reading, counts[`${reading}.session.eventBatch`]?.n ?? 0]));
  if (name === 'A, covered') act(() => useLayout.getState().closeDestination());
  if (name === 'A, hidden') act(() => setHidden(false));
  await pass(1_000);
  return { ...commits, ...client };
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

const readings = new Map<RenderCase, Readings>();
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
  await act(async () => void render(<App />));
  await pass(200);
  act(() => useLayout.setState({ main: { ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [sessionTab(SESSIONS.a), sessionTab(SESSIONS.b)], activeTabId: sessionTab(SESSIONS.a).id }, { tabs: [channelTab], activeTabId: channelTab.id }] } }));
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
    const read = await runCase(main, name);
    delete read.cards;
    readings.set(name, read);
  }
  await act(async () => void (await panelHost.closeTab(files)));
  await pass(1_000);
  facts.cards = sceneFacts();
  for (const name of RENDER_CASES) readings.set(name, { ...readings.get(name), cards: (await runCase(main, name)).cards });
  if (READINGS_OUT) writeFileSync(READINGS_OUT, `${JSON.stringify(Object.fromEntries(readings), null, 2)}\n`);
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
  });

  for (const name of RENDER_CASES)
    it(`case ${name}: no surface commits more than its ceiling over ${BATCHES} batches`, () => {
      const read = readings.get(name)!;
      const over = Object.entries(RENDER_BUDGET[name]).flatMap(([reading, ceiling]) =>
        'max' in ceiling && read[reading as Reading]! > ceiling.max ? [`${reading}: ${read[reading as Reading]} over its ceiling ${ceiling.max} (read at ${ceiling.since})`] : [],
      );
      expect(over).toEqual([]);
    });
});
