// The spaces in `layout.json` (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Bindings 7 and 8): a layout this
// build wrote read back, the first start over the one strip of the build before, and the two builds taking turns over one
// file, that build's side played by its own reader and writer (`layout-build-one-strip.ts`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, LayoutKeySchema, storedMain, type PaneState, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { CLOSED_MAX, OPEN_RECENT, olderChanges, projectedOf, ProjectedSchema, projectMain, projectSide, RECENT_MAX, SpacesSchema, StoredSpaceSchema, toMain, toSide } from '@shared/layout/spaces';
import { fakeClient } from '../../../../test/support/fake-client';
import { olderLaunch, type OlderTab } from '../../../../test/support/layout-build-one-strip';
import { at, OTHER_MACHINE, TEST_MACHINE as M } from '../../../../test/support/machine';
import { surfaceTabs } from '../panel/surface-model';
import { createLayoutStore, storedLayout, type LayoutState } from './layout';
import { allTabs } from './layout-model';
import { chatId, HOME, shownKey, sideOf, spaceKeys, stripOfSpace, type SpaceKey } from './spaces';
import { openSessions, spaceOfStoreKey, spaceStoreKey } from './spaces-stored';

const A = at('app-a' as AppSessionId);
const B = at('app-b' as AppSessionId);
const C = at('app-c' as AppSessionId);
const D = at('app-d' as AppSessionId);
type Store = ReturnType<typeof createLayoutStore>;
type File = Record<string, unknown>;

const chat = (session: AppSessionId) => ({ id: chatId(session), kind: 'session' as const, appSessionId: session, pinned: false });
const fileTab = (path: string, session: AppSessionId | null, line: number | null = null) => ({ id: `file:${M}:${path}`, kind: 'file' as const, path, line, appSessionId: session, machine: M, pinned: false });
const tool = (id: string, toolId = 'terminal'): TabRef => ({ id, kind: 'tool', toolId, pinned: false });
const artifact = { id: `artifact:${M}:deck`, kind: 'artifact' as const, artifactId: 'deck', machine: M, pinned: false };

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** The file this state is stored as. */
const saved = (state: LayoutState): File => clone(Object.fromEntries([...storedLayout(state)].filter(([, value]) => value !== null)));

/** A launch of this build over `file`; `writes`: what it wrote at the start, and the file after it. */
async function launch(file: File, known: (id: AppSessionId) => boolean = () => true) {
  const fake = fakeClient({ 'layout.list': { keys: Object.keys(file) }, 'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }), 'layout.commit': undefined });
  const store = createLayoutStore();
  await store.getState().hydrate(fake.client, known, { multiInstance: () => true });
  const entries = (fake.invoked('layout.commit') as { entries: { key: string; value: unknown }[] }[]).flatMap((commit) => commit.entries);
  const after: File = Object.fromEntries(Object.entries({ ...file, ...Object.fromEntries(entries.map(({ key, value }) => [key, value])) }).filter(([, value]) => value !== null));
  return { store, state: store.getState(), wrote: entries.map(({ key }) => key), file: clone(after) };
}

/** Every space, whole and by its tabs: what the two builds taking turns may only add to. */
const drawn = (state: LayoutState) =>
  Object.fromEntries(spaceKeys(state).filter((key) => key !== HOME || (stripOfSpace(state, HOME)?.panes[0].tabs.length ?? 0) + sideOf(state, HOME).length > 0).sort().map((key) => {
    const strip = stripOfSpace(state, key)!;
    const parked = key === shownKey(state) ? { panel: state.regions.panel, widths: state.panelWidths } : { panel: state.spaces.get(key)!.panel, widths: state.spaces.get(key)!.widths };
    return [key, {
      panes: strip.panes.map((pane) => [pane.tabs, pane.activeTabId]), focus: strip.focusedPane, ratio: strip.splitRatio, floating: strip.floating, closed: strip.closedTabs,
      side: sideOf(state, key), front: surfaceTabs(state, key === HOME ? null : (key as AppSessionId)).map((ref) => ref.id), column: parked,
    }];
  }));
const ids = (state: LayoutState, key: SpaceKey) => ({ main: allTabs(stripOfSpace(state, key)!).map((tab) => tab.id), side: sideOf(state, key).map((ref) => ref.id) });

// Two sessions as the person left them. A: its chat, a terminal and a guest in main, split; a file and a Files tab with a file
// on the right. B: a file and an artifact in main, its chat on the right. A terminal shown in every session, on the right; a
// Tasks tab shown in every session, in the main area. Diagnostics in the home space. B is shown.
function lived(): Store {
  const store = createLayoutStore();
  store.setState({ hydrated: true });
  const s = store.getState;
  s().openTab({ kind: 'diagnostics' });
  s().openSession(A);
  s().placeTab(A, tool('terminal:a1'), { place: 'main' }, true);
  s().setPanelParams('terminal:a1', { cwd: '/r' });
  s().openSession(C, { here: { place: 'main', pane: 'other' } });
  s().setSplitRatio(0.62);
  s().placeTab(A, fileTab('/r/notes.md', A, 4), { place: 'side' }, true);
  s().placeTab(A, tool('files:a2', 'files'), { place: 'side', group: 'lower' }, true);
  s().setPanelParams('files:a2', { file: '/r/app.ts', line: 7 });
  s().placeTab(A, tool('terminal:p1'), { place: 'side' }, true);
  s().setPanelTabPinned(A, 'terminal:p1', true);
  s().setPanelParams('terminal:p1', { cwd: '/shared' });
  s().placeTab(A, tool('tasks:p2', 'tasks'), { place: 'main' }, false);
  s().setPanelTabPinned(A, 'tasks:p2', true);
  s().setPanelWidth(512);
  s().placeTab(A, tool('terminal:gone'), { place: 'side' }, true);
  s().closeTab('terminal:gone');
  s().openSession(B);
  s().openTab({ kind: 'file', path: '/r/b.ts', line: 9, appSessionId: B, machine: M });
  s().openTab({ kind: 'artifact', artifactId: 'deck', machine: M });
  s().moveTo(chatId(B), { place: 'side' });
  return store;
}

describe('a layout this build wrote', () => {
  it('comes back whole: every space, its places, fronts, split, widths, params, closed tabs and the tools shown everywhere', async () => {
    const was = lived().getState();
    const { state, wrote } = await launch(saved(was));
    expect(drawn(state)).toEqual(drawn(was));
    for (const key of ['shown', 'recent', 'mainPins', 'panelPinned', 'panelParams', 'regions', 'panelWidths'] as const) expect(state[key], key).toEqual(was[key]);
    expect(wrote).toEqual([]);
    expect(state.panelParams).toMatchObject({ 'terminal:a1': { cwd: '/r' }, 'files:a2': { file: '/r/app.ts', line: 7 }, 'terminal:p1': { cwd: '/shared' } });
  });

  // Acceptance 2, "and again after a restart": the home space was in front, though sessions had been shown before it.
  it('opens the home space again when that was shown, the sessions shown before it still listed', async () => {
    const store = lived();
    store.getState().goTo(null);
    const was = store.getState();
    const { state, wrote } = await launch(saved(was));
    expect([state.shown, state.recent, allTabs(state.main).map((tab) => tab.id)]).toEqual([null, [B, A], ['tasks:p2', 'diagnostics']]);
    expect(drawn(state)).toEqual(drawn(was));
    expect(wrote).toEqual([]);
  });

  it.each(['shown', 'left for a session'])('the home space comes back with its tabs where they stood, %s', async (how) => {
    const store = createLayoutStore();
    store.setState({ hydrated: true });
    const s = store.getState;
    s().openTab({ kind: 'diagnostics' });
    s().placeTab(null, artifact, { place: 'side' }, true);
    s().placeTab(null, tool('terminal:h1'), { place: 'side' }, true);
    s().setPanelWidth(498);
    if (how !== 'shown') s().openSession(A);
    const was = s();
    expect(ids(was, HOME)).toEqual({ main: ['diagnostics'], side: [artifact.id, 'terminal:h1'] });
    const { state, wrote } = await launch(saved(was));
    expect(drawn(state)).toEqual(drawn(was));
    expect([state.shown, wrote]).toEqual([was.shown, []]);
  });

  it('stores what its own schemas take, under keys the layout store takes', () => {
    const file = saved(lived().getState());
    for (const key of Object.keys(file)) expect(LayoutKeySchema.safeParse(key).success, key).toBe(true);
    for (const [key, value] of Object.entries(file)) if (spaceOfStoreKey(key) !== null) expect(StoredSpaceSchema.safeParse(value).data, key).toEqual(value);
    expect(SpacesSchema.safeParse(file.spaces).data).toEqual(file.spaces);
    expect(ProjectedSchema.safeParse(file['spaces.projected']).data).toEqual(file['spaces.projected']);
    expect(Object.keys(file).filter((key) => spaceOfStoreKey(key) !== null).sort()).toEqual([`space.${A}`, `space.${B}`, 'space.@home'].sort());
    expect([spaceOfStoreKey(spaceStoreKey(A)), spaceOfStoreKey(spaceStoreKey(HOME)), spaceOfStoreKey(`panel.${A}`), spaceOfStoreKey('spaces')]).toEqual([A, HOME, null, null]);
  });

  it('a space nothing was opened in costs no key, and reads back as its chat', async () => {
    const store = createLayoutStore();
    store.getState().openSession(A);
    store.getState().openSession(B);
    const file = saved(store.getState());
    expect(Object.keys(file).filter((key) => key.startsWith('space.'))).toEqual([]);
    const { state } = await launch(file);
    expect([state.shown, state.recent, ids(state, B)]).toEqual([B, [B, A], { main: [chatId(B)], side: [] }]);
    expect(allTabs(state.main)).toEqual([chat(B)]);
  });

  // P5 O6 M2: a tab of a machine that is not reached yet is named by the title it had.
  it('keeps a chat’s last-known title and its pin, though nothing else is open beside it', async () => {
    const remote = `${OTHER_MACHINE}/far` as AppSessionId;
    const store = createLayoutStore();
    const fake = fakeClient({ 'layout.list': { keys: [] }, 'layout.get': () => ({ value: null }), 'layout.commit': undefined });
    await store.getState().hydrate(fake.client, () => true, { titleOf: (id) => (id === remote ? 'Far away' : undefined) });
    store.getState().openSession(remote);
    store.getState().openSession(A);
    store.getState().togglePinned(chatId(A));
    const { store: next } = await launch(saved(store.getState()));
    expect(allTabs(next.getState().main)).toEqual([{ ...chat(A), pinned: true }]);
    next.getState().openSession(remote);
    expect(allTabs(next.getState().main)).toEqual([{ ...chat(remote), title: 'Far away' }]);
  });

  // "A value this build cannot read costs that one space, never the others."
  it.each([
    ['not a space at all', 'invented'],
    ['a later version', { version: 2, invented: true }],
    ['a space with a field that is wrong', (value: Record<string, unknown>) => ({ ...value, main: { panes: 'none' } })],
  ])('a space whose value is %s starts again with its chat; every other is as it was, and the value stays until it changes', async (_, broken) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const was = lived().getState();
    const file = saved(was);
    const value = typeof broken === 'function' ? broken(file[`space.${A}`] as Record<string, unknown>) : broken;
    const { state, file: after } = await launch({ ...file, [`space.${A}`]: value });
    expect(warn).toHaveBeenCalledExactlyOnceWith('[layout] a stored space is not a valid value; it starts again with its chat');
    warn.mockRestore();
    const [now, before] = [drawn(state), drawn(was)];
    expect({ ...now, [A]: null }).toEqual({ ...before, [A]: null });
    expect(after[`space.${A}`]).toEqual(value);
  });

  it('a tab of a kind a later build added is dropped alone', async () => {
    const file = saved(lived().getState());
    const value = file[`space.${B}`] as { main: { panes: PaneState[] }; side: { tabs: unknown[] } };
    const later = { id: 'canvas:1', kind: 'canvas', pinned: false };
    const with_ = { ...value, main: { ...value.main, panes: [{ ...value.main.panes[0], tabs: [...value.main.panes[0].tabs, later] }] }, side: { ...value.side, tabs: [...value.side.tabs, { id: 'canvas:2', toolId: 'tab', pinned: false, tab: { ...later, id: 'canvas:2' } }] } };
    const { state } = await launch({ ...file, [`space.${B}`]: with_ });
    expect(drawn(state)).toEqual(drawn(lived().getState()));
  });

  it('a session that is gone takes its space and its tabs in every other', async () => {
    const { state } = await launch(saved(lived().getState()), (id) => id !== C && id !== B);
    expect(state.shown).toBe(A); // the one shown before
    expect(spaceKeys(state)).not.toContain(B);
    expect(ids(state, A).main).not.toContain(chatId(C));
    expect(state.recent).toEqual([A]);
  });

  it('what a session that is gone left is taken out of the file with it; a value that cannot be read stays', async () => {
    const file = saved(lived().getState());
    const { file: after } = await launch(file, (id) => id !== A && id !== C);
    expect(Object.keys(after).filter((key) => key.includes(A))).toEqual([]);
    expect(Object.keys(after)).toEqual(expect.arrayContaining([`space.${B}`]));
    // a later launch at which nothing is known of the session yet finds nothing of it
    expect(spaceKeys((await launch(after)).state)).not.toContain(A);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const later = { version: 2, invented: true };
    expect((await launch({ ...file, [`space.${A}`]: later, [`panel.${A}`]: later }, (id) => id !== A)).file).toMatchObject({ [`space.${A}`]: later, [`panel.${A}`]: later });
    warn.mockRestore();
  });

  it('keeps ten closed tabs a space and sixty-four sessions shown, and counts the shown space and eight others as open', () => {
    const store = createLayoutStore();
    for (let i = 0; i < RECENT_MAX + 10; i++) store.getState().openSession(at(`many-${i}` as AppSessionId));
    store.getState().openSession(A);
    store.getState().openSession(B, { here: { place: 'side' } });
    for (let i = 0; i < CLOSED_MAX + 3; i++) {
      store.getState().placeTab(A, tool(`x${i}`), { place: 'main' }, false);
      store.getState().closeTab(`x${i}`);
    }
    const file = saved(store.getState());
    expect((file.spaces as { recent: unknown[] }).recent).toHaveLength(RECENT_MAX);
    expect((file[`space.${A}`] as { closed: unknown[] }).closed).toHaveLength(CLOSED_MAX);
    expect(SpacesSchema.safeParse(file.spaces).success && StoredSpaceSchema.safeParse(file[`space.${A}`]).success).toBe(true);
    expect(openSessions(store.getState())).toEqual([A, B, ...Array.from({ length: OPEN_RECENT }, (_, i) => at(`many-${RECENT_MAX + 9 - i}` as AppSessionId))]);
  });
});

// Binding 8: today's strip, with its side lists, divided among the sessions its tabs belong to.
describe('the first start over the one strip', () => {
  const agent = { id: `agent:${B}:a1`, kind: 'agent' as const, appSessionId: B, agentId: 'a1' as AgentId, pinned: false };
  const review = { id: 'review:b1', toolId: 'review', pinned: false };
  const files = { id: 'files:a1', toolId: 'files', pinned: false };
  const pin = { id: 'terminal:p1', toolId: 'terminal', pinned: true };
  const older = (given: File): File => ({
    regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, width: 444 } }, 'panel.pinned': [], 'panelTools.groups': { version: 1, lower: {} }, 'panelTools.widths': { version: 1, wide: 444, narrow: null }, 'cards.open': { version: 1, open: [] }, ...given,
  });
  const strip: Strip = {
    panes: [
      { tabs: [{ ...fileTab('/r/pinned.md', A), pinned: true }, chat(A), chat(B), fileTab('/r/b.ts', B, 3), { ...artifact }], activeTabId: chatId(B) },
      { tabs: [chat(C), agent, fileTab('/r/loose.txt', null), fileTab('/r/a.ts', A)], activeTabId: `file:${M}:/r/a.ts` },
    ],
    focusedPane: 0, splitRatio: 0.4, closedTabs: [{ tab: fileTab('/r/closed.ts', C), place: 'main', pane: 0, index: null }],
  };
  // its closed history is in `main.tabs` there
  const stored = { ...storedMain(strip), closedTabs: strip.closedTabs.map((entry) => entry.tab) };
  const profile = older({
    'main.tabs': stored, 'panel.pinned': [pin], [`panel.${A}`]: { tabs: [files], activeTabId: files.id }, [`panel.${B}`]: { tabs: [review], activeTabId: review.id }, [`panel.${D}`]: { tabs: [{ ...review, id: 'review:d1' }], activeTabId: 'review:d1' },
    'panelTools.params': { version: 1, params: { [files.id]: { root: '/r' }, [pin.id]: { cwd: '/' } } },
  });

  it('puts every tab in the space of the session it belongs to, with its order, pin, pane and front tab', async () => {
    const { state } = await launch(profile);
    expect([state.shown, state.recent]).toEqual([B, [B, A, C]]);
    const panes = (key: SpaceKey) => stripOfSpace(state, key)!.panes.map((pane) => [pane.tabs.map((tab) => tab.id), pane.activeTabId]);
    expect(panes(A)).toEqual([[[`file:${M}:/r/pinned.md`, chatId(A)], chatId(A)], [[`file:${M}:/r/a.ts`], `file:${M}:/r/a.ts`]]);
    expect(stripOfSpace(state, A)!.panes[0].tabs[0].pinned).toBe(true);
    // the tabs of no session go to the space that was in front
    expect(panes(B)).toEqual([[[chatId(B), `file:${M}:/r/b.ts`, artifact.id], chatId(B)], [[agent.id, `file:${M}:/r/loose.txt`], agent.id]]);
    expect(panes(C)).toEqual([[[chatId(C)], chatId(C)]]);
    expect(stripOfSpace(state, C)!.closedTabs.map((entry) => entry.tab.id)).toEqual([`file:${M}:/r/closed.ts`]);
    expect([stripOfSpace(state, B)!.splitRatio, stripOfSpace(state, B)!.focusedPane]).toEqual([0.4, 0]);
  });

  // Expand folds the one side column with its float; a session's part of the strip without that float has nothing to fold it.
  it.each([
    ['folded by the floating chat', true, false],
    ['closed by the person', undefined, true],
  ])('a side column %s opens only if a fold closed it, in a space that does not get the float', async (_, foldedPanel, collapsed) => {
    const both: Strip = {
      panes: [{ tabs: [chat(A), fileTab('/r/a.ts', A)], activeTabId: chatId(A) }, { tabs: [chat(B)], activeTabId: chatId(B) }],
      focusedPane: 0, splitRatio: 0.5, floating: { sessionTabId: chatId(B), ...(foldedPanel && { foldedPanel }) }, closedTabs: [],
    };
    const { state } = await launch(older({ 'main.tabs': storedMain(both), regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, collapsed: true } }, [`panel.${B}`]: { tabs: [review], activeTabId: review.id } }));
    expect(state.shown).toBe(A);
    expect([state.main.floating, state.spaces.get(B)!.main.floating]).toEqual([undefined, undefined]);
    expect([state.regions.panel.collapsed, state.spaces.get(B)!.panel.collapsed]).toEqual([collapsed, collapsed]);
  });

  it('a side column stays folded in the space that gets the float it is folded for', async () => {
    const both: Strip = {
      panes: [{ tabs: [chat(A), chat(B)], activeTabId: chatId(A) }, { tabs: [fileTab('/r/a.ts', A)], activeTabId: `file:${M}:/r/a.ts` }],
      focusedPane: 1, splitRatio: 0.5, floating: { sessionTabId: chatId(A), foldedPanel: true }, closedTabs: [],
    };
    const { state } = await launch(older({ 'main.tabs': storedMain(both), regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, collapsed: true } } }));
    expect([state.shown, state.main.floating, state.regions.panel.collapsed]).toEqual([A, { sessionTabId: chatId(A), foldedPanel: true }, true]);
    expect(state.spaces.get(B)!.panel.collapsed).toBe(false);
  });

  it('keeps each side list, its params and its width where they were, a session with no main tab among them', async () => {
    const { state } = await launch(profile);
    expect([ids(state, A).side, ids(state, B).side, ids(state, D)]).toEqual([[files.id], [review.id], { main: [chatId(D)], side: ['review:d1'] }]);
    expect([state.panelPinned, state.panelParams]).toEqual([[pin], { [files.id]: { root: '/r' }, [pin.id]: { cwd: '/' } }]);
    expect([state.regions.panel.width, state.panelWidths.wide, state.spaces.get(A)?.widths.wide]).toEqual([444, 444, 444]);
  });

  it('drops no tab, for any split of a strip among sessions, and the second start finds what the first left', async () => {
    let word = 11;
    const next = (n: number) => { word = (word * 1103515245 + 12345) % 2147483648; return Math.floor((word / 2147483648) * n); };
    const pool = (): TabRef[] => [chat(A), chat(B), chat(C), agent, artifact, { id: 'diagnostics', kind: 'diagnostics', pinned: false }, ...Array.from({ length: 6 }, (_, i) => fileTab(`/r/${i}.ts`, [A, B, C, D, null][next(5)]))];
    for (let run = 0; run < 60; run++) {
      const tabs = pool().filter(() => next(3) > 0).map((tab): TabRef => ({ ...tab, pinned: next(4) === 0 })).sort((a, b) => Number(b.pinned) - Number(a.pinned));
      const cut = next(tabs.length + 1);
      const rows = [tabs.slice(0, cut), tabs.slice(cut)].filter((row) => row.length > 0);
      if (rows.length === 0) continue;
      const main = { panes: rows.map((row) => ({ tabs: row, activeTabId: row[next(row.length)].id })) as Strip['panes'], focusedPane: next(rows.length) as 0 | 1, splitRatio: 0.5, closedTabs: [] };
      const first = await launch(older({ 'main.tabs': storedMain(main) }));
      const found = spaceKeys(first.state).flatMap((key) => ids(first.state, key).main);
      const had = tabs.map((tab) => tab.id);
      expect(found.filter((id) => had.includes(id)).sort(), `run ${run}`).toEqual([...had].sort()); // each once
      expect(found.filter((id) => !had.includes(id)).every((id) => id.startsWith('session:')), 'only chats are added').toBe(true);
      const front = main.panes[main.focusedPane]!.activeTabId;
      expect(allTabs(first.state.main).map((tab) => tab.id), 'the tab in front is in the space shown').toContain(front);
      const second = await launch(first.file);
      expect(drawn(second.state)).toEqual(drawn(first.state));
      expect(second.wrote).toEqual([]);
    }
  });

  it('with no layout at all, starts with the home space, empty', async () => {
    const { state } = await launch({});
    expect([state.shown, state.recent, spaceKeys(state), state.main]).toEqual([null, [], [HOME], LAYOUT_DEFAULTS.main]);
  });
});

// Binding 7: the owner goes back and forth between this build and the installed one over one file.
describe('taking turns with the build before spaces', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());
  const spacesOf = (file: File) => Object.fromEntries(Object.entries(file).filter(([key]) => key.startsWith('space')));

  it('that build reads every key it asks for, and opens usable tabs: the shown space’s, then the sessions shown last', () => {
    const state = lived().getState();
    const older = olderLaunch(saved(state));
    expect([older.rejected, older.dropped]).toEqual([[], 0]);
    expect(older.tabs().map((tab) => tab.id)).toEqual([`file:${M}:/r/b.ts`, artifact.id, chatId(B), chatId(A)]);
    expect(older.front()).toBe(artifact.id);
    // a tool stands in its session's list there, wherever it stands here; the ones shown in every session are its pins
    expect(older.list(A)).toEqual([{ id: 'files:a2', toolId: 'files', pinned: false }, { id: 'terminal:a1', toolId: 'terminal', pinned: false }]);
    expect(older.pins().map((ref) => ref.id)).toEqual(['terminal:p1', 'tasks:p2']);
    expect(older.params()).toEqual({ 'terminal:a1': { cwd: '/r' }, 'files:a2': { file: '/r/app.ts', line: 7 }, 'terminal:p1': { cwd: '/shared' } });
  });

  it('a split with a floating card, and a space with only tools in main, are read there too', async () => {
    const store = createLayoutStore();
    const s = store.getState;
    s().openSession(A);
    s().openTab({ kind: 'artifact', artifactId: 'deck', machine: M }, { pane: 'other' });
    s().floatSplit(chatId(A));
    expect(olderLaunch(saved(s())).rejected).toEqual([]);
    s().openSession(B);
    s().placeTab(B, tool('terminal:b1'), { place: 'main' }, true);
    s().moveTo(chatId(B), { place: 'side' });
    expect(allTabs(s().main).map((tab) => tab.id)).toEqual(['terminal:b1']);
    const older = olderLaunch(saved(s()));
    expect([older.rejected, older.front(), older.tabs().map((tab) => tab.id)]).toEqual([[], chatId(B), [chatId(B), chatId(A)]]);
  });

  it('opened and closed there with nothing done, comes back as it was left, with nothing written', async () => {
    const was = lived().getState();
    const file = olderLaunch(saved(was)).leaves();
    const { state, wrote } = await launch(file);
    expect(drawn(state)).toEqual(drawn(was));
    expect(wrote.filter((key) => key.startsWith('space.') || key === 'spaces')).toEqual([]);
  });

  // Acceptance 6.
  it('a main tab and a side file opened there join their sessions; every space is as it was; nothing doubled, twice round', async () => {
    let was = lived().getState();
    let file = saved(was);
    for (const round of [1, 2, 3]) {
      const older = olderLaunch(file);
      expect(older.rejected).toEqual([]);
      const main = fileTab(`/r/there-${round}.ts`, A, round);
      older.openMain(main as OlderTab);
      const side = { id: `files:there${round}`, toolId: 'files', pinned: false };
      older.openSide(B, side, { file: `/r/side-${round}.ts`, line: round, preview: false });
      expect(spacesOf(older.leaves())).toEqual(spacesOf(file)); // it leaves this build's keys alone
      const next = await launch(older.leaves());
      expect(next.state.shown).toBe(A); // what was in front there
      const [now, before] = [drawn(next.state), drawn(was)];
      expect(ids(next.state, A)).toEqual({ main: [...ids(was, A).main, main.id], side: ids(was, A).side });
      expect(ids(next.state, B)).toEqual({ main: ids(was, B).main, side: [...ids(was, B).side, side.id] });
      expect(allTabs(next.state.main).find((tab) => tab.id === main.id)).toEqual(main);
      expect(next.state.panelParams).toEqual({ ...was.panelParams, [side.id]: { file: `/r/side-${round}.ts`, line: round, preview: false } });
      expect({ ...now, [A]: null, [B]: null }).toEqual({ ...before, [A]: null, [B]: null });
      expect(next.state.recent).toEqual([A, B]);
      // and a second start of this build finds the same, with nothing left to join
      const again = await launch(next.file);
      expect(drawn(again.state)).toEqual(now);
      expect(again.wrote).toEqual([]);
      next.store.getState().openSession(B);
      was = next.store.getState();
      file = saved(was);
    }
  });

  it('a write there cut short leaves a file this build opens with every space, whatever of it landed', async () => {
    const was = lived().getState();
    const older = olderLaunch(saved(was));
    older.openMain(fileTab('/r/there.ts', A) as OlderTab);
    older.openSide(B, { id: 'files:there', toolId: 'files', pinned: false }, { file: '/r/side.ts', line: null });
    older.closeMain(artifact.id);
    for (let n = 0; n <= older.writes().length; n++) {
      const { state } = await launch(older.leaves(n));
      for (const key of [A, B] as const) {
        const [now, before] = [ids(state, key), ids(was, key)];
        expect(now.main, `${n} writes landed`).toEqual(expect.arrayContaining(before.main));
        expect(now.side, `${n} writes landed`).toEqual(expect.arrayContaining(before.side));
        expect(new Set([...now.main, ...now.side]).size).toBe(now.main.length + now.side.length);
        expect(now.main.length + now.side.length - before.main.length - before.side.length).toBeLessThanOrEqual(1);
      }
    }
  });

  // This build's spaces are complete by themselves: a tab closed there was that build's copy of it.
  it('a tab closed there is still here, and one closed here does not come back from there', async () => {
    const store = lived();
    const older = olderLaunch(saved(store.getState()));
    older.closeMain(artifact.id);
    older.closeSide(A, 'files:a2');
    const { store: back } = await launch(older.leaves());
    expect(ids(back.getState(), B).main).toContain(artifact.id);
    expect(ids(back.getState(), A).side).toContain('files:a2');
    expect(back.getState().panelParams['files:a2']).toEqual({ file: '/r/app.ts', line: 7 }); // its params with it
    back.getState().closeTab(artifact.id);
    const there = olderLaunch(saved(back.getState()));
    expect(there.tabs().map((tab) => tab.id)).not.toContain(artifact.id);
    const { state } = await launch(there.leaves());
    expect(spaceKeys(state).flatMap((key) => ids(state, key).main)).not.toContain(artifact.id);
  });

  it('a session opened there is shown here after it, a session tab brought in front there too', async () => {
    const was = lived().getState();
    const opened = olderLaunch(saved(was));
    opened.openMain(chat(D) as OlderTab);
    const { state } = await launch(opened.leaves());
    expect([state.shown, ids(state, D)]).toEqual([D, { main: ['tasks:p2', chatId(D)], side: [] }]); // the tool shown in every session is in it
    const shown = olderLaunch(saved(was));
    shown.show(chatId(A));
    expect((await launch(shown.leaves())).state.shown).toBe(A);
  });

  it('a session opened there while the list of those shown is full takes the place of the oldest, and every start reads the list', async () => {
    const store = createLayoutStore();
    store.setState({ hydrated: true });
    for (let i = 0; i < RECENT_MAX; i++) store.getState().openSession(at(`many-${i}` as AppSessionId));
    store.getState().openSession(A);
    store.getState().placeTab(A, tool('terminal:p1'), { place: 'side' }, true);
    store.getState().setPanelTabPinned(A, 'terminal:p1', true);
    const older = olderLaunch(saved(store.getState()));
    older.openMain(chat(D) as OlderTab);
    older.show(chatId(A));
    const { state, file } = await launch(older.leaves());
    expect([state.shown, state.recent.length, state.recent.at(-1)]).toEqual([A, RECENT_MAX, D]);
    const again = await launch(file);
    expect([again.state.recent, again.state.panelPinned.map((ref) => ref.id), again.wrote]).toEqual([state.recent, ['terminal:p1'], []]);
  });

  // That build has one tab for a file, whichever session it was opened from last.
  it('a file of one session opened again from another there is open in both here, and the other session is shown', async () => {
    const was = lived().getState(); // B is shown, with its file
    const path = `file:${M}:/r/b.ts`;
    const older = olderLaunch(saved(was));
    older.show(chatId(A));
    older.openMain(fileTab('/r/b.ts', A, 2) as OlderTab);
    const next = await launch(older.leaves());
    expect(next.state.shown).toBe(A);
    expect(ids(next.state, A)).toEqual({ main: [...ids(was, A).main, path], side: ids(was, A).side });
    expect(drawn(next.state)[B]).toEqual(drawn(was)[B]);
    expect(allTabs(next.state.main).find((tab) => tab.id === path)).toEqual(fileTab('/r/b.ts', A, 2));
    // nothing done there, nothing comes of it again
    const again = await launch(olderLaunch(next.file).leaves());
    expect(drawn(again.state)).toEqual(drawn(next.state));
    // a file of the session it was already of, in front there, is this build's own tab
    const same = olderLaunch(saved(was));
    same.openMain(fileTab('/r/b.ts', B, 40) as OlderTab);
    expect(drawn((await launch(same.leaves())).state)).toEqual(drawn(was));
  });

  it('a tab of no session opened there goes to the session that was in front last there', async () => {
    const was = lived().getState();
    const report = { ...artifact, id: `artifact:${M}:report`, artifactId: 'report' };
    const older = olderLaunch(saved(was));
    older.show(chatId(A));
    older.openMain(report as OlderTab);
    const { state } = await launch(older.leaves());
    expect([state.shown, ids(state, A).main]).toEqual([A, [...ids(was, A).main, report.id]]);
    expect(drawn(state)[B]).toEqual(drawn(was)[B]);
    // this build's own tab of no session, brought in front there, is in the space it stands in
    const back = olderLaunch(saved(was));
    back.show(chatId(A));
    back.show(artifact.id);
    expect(drawn((await launch(back.leaves())).state)).toEqual(drawn(was));
  });

  it('a tool shown everywhere there is shown everywhere here; its preview taken to another file there keeps that file', async () => {
    const was = lived().getState();
    const older = olderLaunch(saved(was));
    older.setParams('files:a2', { file: '/r/elsewhere.ts', line: 2 });
    older.openSide(B, { id: 'review:there', toolId: 'review', pinned: false });
    older.pin(B, 'review:there');
    const { state } = await launch(older.leaves());
    expect(state.panelParams['files:a2']).toEqual({ file: '/r/elsewhere.ts', line: 2 });
    expect(state.panelPinned.map((ref) => ref.id).sort()).toEqual(['review:there', 'terminal:p1']);
    expect(state.mainPins.map((ref) => ref.id)).toEqual(['tasks:p2']);
  });

  it('a file opened beside a chat there that this build shows in that session already is not doubled', async () => {
    const was = lived().getState();
    const older = olderLaunch(saved(was));
    older.openSide(A, { id: 'files:again', toolId: 'files', pinned: false }, { file: '/r/notes.md', line: 1 });
    const { state } = await launch(older.leaves());
    expect(ids(state, A)).toEqual(ids(was, A));
  });

  it('nor one opened as a main tab there that a Files tab shows here, in either place', async () => {
    for (const place of ['side', 'main'] as const) {
      const store = lived();
      store.getState().openSession(A);
      if (place === 'main') store.getState().moveTo('files:a2', { place: 'main' });
      const was = store.getState();
      const older = olderLaunch(saved(was));
      older.openMain(fileTab('/r/app.ts', A, 1) as OlderTab);
      const { state } = await launch(older.leaves());
      expect([state.shown, ids(state, A)], place).toEqual([A, ids(was, A)]);
    }
  });

  it('a session removed while that build ran takes its space; a file it had opened goes to the space in front', async () => {
    const was = lived().getState();
    const older = olderLaunch(saved(was));
    older.openMain(fileTab('/r/orphan.ts', A) as OlderTab);
    const { state } = await launch(older.leaves(), (id) => id !== A);
    expect(spaceKeys(state)).not.toContain(A);
    expect([state.shown, ids(state, B).main]).toEqual([B, [...ids(was, B).main, `file:${M}:/r/orphan.ts`]]);
  });
});

describe('what the build before is given, and what it did', () => {
  it('a tab’s two forms are one tab, nothing lost either way', () => {
    for (const tab of [tool('t1'), { ...tool('t2'), pinned: true }, chat(A), fileTab('/r/a.ts', A, 3), artifact] as TabRef[]) expect(toMain(toSide(tab))).toEqual(tab);
  });

  it('projects the shown space’s main kinds and at most eight other sessions, each once', () => {
    const pane = { tabs: [tool('t1'), chat(A)], activeTabId: 't1' };
    const main = projectMain({ main: { panes: [pane], focusedPane: 0, splitRatio: 0.5 }, side: [toSide(fileTab('/r/a.ts', A)), toSide(tool('s1')), toSide(chat(B))] }, [B, ...Array.from({ length: 12 }, (_, i) => at(`r${i}` as AppSessionId))]);
    const [only] = main.sets.none!.panes;
    expect(only.tabs.map((tab) => tab.id)).toEqual([chatId(A), `file:${M}:/r/a.ts`, chatId(B), ...Array.from({ length: 7 }, (_, i) => chatId(at(`r${i}` as AppSessionId)))]);
    expect(only.activeTabId).toBe(chatId(A)); // a tool in front has no tab there
    expect(projectSide({ main: { panes: [pane], focusedPane: 0, splitRatio: 0.5 }, side: [toSide(fileTab('/r/a.ts', A)), toSide(tool('s1'))] }).map((ref) => ref.id)).toEqual(['s1', 't1']);
  });

  it('takes its own projection coming back for no act, a repair that only took fields away included', () => {
    const main = storedMain({ panes: [{ tabs: [chat(A)], activeTabId: chatId(A) }], focusedPane: 0, splitRatio: 0.5 });
    const refs = [{ id: 'files:1', toolId: 'files', pinned: false }];
    const lists = new Map([[A as string, refs]]);
    const wrote = projectedOf(main, lists, [], { 'files:1': { file: '/r/a.ts', preview: true } });
    const none = { main: [], front: null, side: new Map(), params: new Map() };
    for (const params of [{ 'files:1': { file: '/r/a.ts', preview: true } }, { 'files:1': { file: '/r/a.ts' } }, {}]) expect(olderChanges(wrote, main, lists, params)).toEqual(none);
    expect(olderChanges(wrote, main, lists, { 'files:1': { file: '/r/other.ts' } }).params).toEqual(new Map([['files:1', { file: '/r/other.ts' }]]));
    // a tab moved from one list to the pins there is no new tab
    expect(olderChanges(wrote, main, new Map([['@pins', refs]]), {}).side).toEqual(new Map());
  });
});
