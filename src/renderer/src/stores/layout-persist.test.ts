import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AppSessionId, ProjectId } from '@shared/graph/ids';
import { EMPTY_TAB_SET, LAYOUT_DEFAULTS, NO_PROJECT, storedMain, stripOf, type LayoutMain, type LayoutRegions, type PanelSurfaces, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { fakeClient } from '../../../../test/support/fake-client';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import type { MawsBridge } from '@shared/ipc/schema';
import { createLayoutStore, LAYOUT_WRITE_DELAY_MS, persistLayout, quietly, storedLayout, type LayoutState } from './layout';
import { sideGroups } from '../panel/surface-model'; // UX wave U8b
import { buildFSchemaOf } from '../../../../test/support/layout-build-f'; // UX wave U8b
import { allTabs } from './layout-model';
import { HOME, stripOfSpace, type SpaceKey } from './spaces';

const A = at('app-a' as AppSessionId);
const B = at('app-b' as AppSessionId);
const C = at('app-c' as AppSessionId);
const surfaceState = (contexts: PanelSurfaces['contexts'] = {}): PanelSurfaces => ({ version: 2, stacks: {}, pinnedTools: [], contexts });
// UX wave U13a: `main.tabs` holds the strip's stored form (`storedMain`); a written value read back as the strip it holds.
const stripIn = (value: unknown): Strip => stripOf(value as LayoutMain).strip;

// The keys a launch of this build has written once (UX wave U8b): after them, a launch is not the first read of a profile.
const SIDE_COLUMN_KEYS = { 'panelTools.groups': { version: 1, lower: {} }, 'panelTools.widths': { version: 1, wide: null, narrow: null }, 'cards.open': { version: 1, open: ['environment'] } };

type Write = { key: string; value: unknown };
type Store = ReturnType<typeof createLayoutStore>;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const kept = (file: Record<string, unknown>) => Object.fromEntries(Object.entries(file).filter(([, value]) => value !== null && value !== undefined));
// layout.json with writes applied, as main keeps it: a null takes the key out.
const applied = (file: Record<string, unknown>, writes: readonly Write[]) => clone(kept({ ...file, ...Object.fromEntries(writes.map(({ key, value }) => [key, value])) }));
const storedOf = (state: LayoutState) => clone(kept(Object.fromEntries(storedLayout(state))));
const tabsIn = (state: LayoutState, key: SpaceKey) => allTabs(stripOfSpace(state, key) ?? LAYOUT_DEFAULTS.main).map((tab) => tab.id);

// layout.json as the build before spaces leaves it: its three fixed keys and the side column's three at their defaults, then
// `given` (an `undefined` value leaves that key out).
const older = (given: Record<string, unknown> = {}) => kept({ regions: LAYOUT_DEFAULTS.regions, 'main.tabs': storedMain(LAYOUT_DEFAULTS.main), 'panel.pinned': [], ...SIDE_COLUMN_KEYS, ...given });

// A store persisting through a fake main whose layout.json holds `file`. `sets()`: every key written, in order; `commits()`:
// the keys of each write of the file; `after()`: the file as the writes left it.
function over(file: Record<string, unknown>) {
  const fake = fakeClient({
    'layout.list': { keys: Object.keys(file) },
    'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }),
    'layout.commit': undefined,
  });
  const store = createLayoutStore();
  const stop = persistLayout(fake.client, store);
  running.push(stop);
  const hydrate = async (known: (id: AppSessionId) => boolean = () => true) => {
    const hydrating = store.getState().hydrate(fake.client, known);
    await vi.runAllTimersAsync();
    await hydrating;
  };
  const writes = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).map(({ entries }) => entries);
  const sets = () => writes().flat();
  return { store, stop, hydrate, sets, commits: () => writes().map((entries) => entries.map(({ key }) => key)), after: () => applied(file, sets()) };
}
const setup = (given: Record<string, unknown> = {}) => over(older(given));

// A file of the build before spaces as this build's first launch over it leaves it.
async function ours(given: Record<string, unknown> = {}, known?: (id: AppSessionId) => boolean) {
  const first = setup(given);
  await first.hydrate(known);
  first.stop();
  return first.after();
}
// Nothing about the spaces is told by which of their keys a change happened to write; a test of one key asks for it.
const valuesOf = (sets: readonly Write[], key: string) => sets.filter((entry) => entry.key === key).map(({ value }) => value);

// A bridge whose `layout.get` of the keys given answers with a failure (`layout.list` among them: its listing).
function failingReads(client: MawsBridge, failing: readonly string[]): MawsBridge {
  const invoke = client.invoke as unknown as (name: string, input: { key?: string }, ...rest: unknown[]) => Promise<unknown>;
  const fails = (name: string, input: { key?: string }) => (name === 'layout.get' ? failing.includes(input.key!) : failing.includes(name));
  return { ...client, invoke: (name: string, input: { key?: string }, ...rest: unknown[]) => (fails(name, input) ? Promise.resolve({ ok: false, error: { code: 'internal', message: 'x' } }) : invoke(name, input, ...rest)) } as unknown as MawsBridge;
}

// Every persistence installed by a test, stopped after it (its beforeunload listener and timers must not leak).
const running: (() => void)[] = [];

describe('layout persistence', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });

  it('writes nothing before hydration, and hydration writes only the keys layout.json lacks and those changed meanwhile, once', async () => {
    const regions = { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, width: 410, sort: 'recency' as const } };
    const { store, hydrate, sets, commits } = setup({ regions, 'main.tabs': undefined });
    store.getState().setSidebar({ width: 260 }); // the persisted value is not known yet: writing now would clobber it
    vi.advanceTimersByTime(1000);
    expect(sets()).toEqual([]);
    await hydrate();
    vi.advanceTimersByTime(1000);
    // W5: the change is replayed over the persisted regions (as a tab opened early is over the tabs) and written once
    const replayed = { ...regions, sidebar: { ...regions.sidebar, width: 260 } };
    expect(commits()).toHaveLength(1);
    const lacked = commits()[0].filter((key) => key !== 'regions');
    for (const key of lacked) expect(Object.keys(older({ 'main.tabs': undefined })), key).not.toContain(key);
    expect(valuesOf(sets(), 'main.tabs')).toEqual([storedMain(LAYOUT_DEFAULTS.main)]); // a first launch materialises the default
    expect(valuesOf(sets(), 'regions')).toEqual([replayed]);
    expect(store.getState().regions).toEqual(replayed);
  });

  // l1-sessions-13 review: main's inactivity sweep keeps the sessions `main.tabs` holds open, so an opening cannot wait
  // for the write delay; a closing can (main keeping a closed tab's session a moment longer archives nothing wrongly).
  it('writes a session that joins the open ones at once, and one that leaves them after the delay', async () => {
    const { store, hydrate, sets, after } = over(await ours());
    await hydrate();
    const written = () => valuesOf(sets(), 'main.tabs');
    const now = () => clone(storedLayout(store.getState()).get('main.tabs'));
    store.getState().openTab({ kind: 'diagnostics' });
    expect(written()).toEqual([]); // no session joined: the delay as before
    store.getState().openSession(A);
    expect(written()).toEqual([now()]);
    expect(JSON.stringify(after()['space.@home'])).toContain('diagnostics'); // the pending diagnostics write went out with it
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS * 2);
    expect(written()).toHaveLength(1);
    store.getState().openSession(B, { here: true }); // a guest
    expect(written()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(0);
    store.getState().openTab({ kind: 'agent', appSessionId: C, agentId: 'agent-1' as AgentId }, { space: A });
    expect(written()).toHaveLength(3);
    expect(written()[2]).toEqual(now());
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    store.getState().closeTab(`session:${B}`);
    expect(written()).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(written()).toHaveLength(4);
    expect(written()[3]).toEqual(now());
  });

  // Binding 9: a window that has visited fifty sessions keeps eight of them awake, and the shown space's.
  it('gives main the shown space’s sessions and the eight shown last as the open ones', async () => {
    const { store, hydrate, after } = over(await ours());
    await hydrate();
    const visited = Array.from({ length: 12 }, (_, i) => at(`visited-${i}` as AppSessionId));
    for (const id of visited) store.getState().openSession(id);
    store.getState().openSession(A);
    store.getState().openSession(B, { here: { place: 'side' } });
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const inFile = stripIn(after()['main.tabs']).panes.flatMap((pane) => pane.tabs.flatMap((tab) => (tab.kind === 'session' ? [tab.appSessionId] : [])));
    expect(inFile).toEqual([A, B, ...visited.slice(-8).reverse()]);
  });

  it('sends what changed while a write was on its way once that write is answered, whole', async () => {
    const { store, hydrate, commits, after } = over(await ours());
    await hydrate();
    store.getState().openSession(A);
    store.getState().openSession(B); // the write of A is on its way
    expect(commits()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(commits()).toHaveLength(2);
    expect(after()).toEqual(storedOf(store.getState()));
  });

  it('writes a session opened before hydration over an existing main.tabs, before any later change and on beforeunload, the saved tabs kept in their space', async () => {
    const notes: TabRef = { id: `file:${TEST_MACHINE}:/invented/notes.md`, kind: 'file', path: '/invented/notes.md', line: null, appSessionId: null, machine: TEST_MACHINE, pinned: false };
    const tabs: TabRef[] = [{ id: 'diagnostics', kind: 'diagnostics', pinned: false }, notes];
    const saved = storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs, activeTabId: 'diagnostics' }] });
    const { store, hydrate, sets, commits, after } = setup({ 'main.tabs': saved });
    store.getState().openSession(A); // a sidebar click or a notification navigation racing the first layout.get
    await hydrate((id) => id === A);
    window.dispatchEvent(new Event('beforeunload'));
    expect(commits()).toHaveLength(1);
    expect(stripIn(valuesOf(sets(), 'main.tabs')[0]).panes[0].tabs.map((t) => t.id)).toEqual([`session:${A}`]);
    expect((after()['space.@home'] as { main: unknown }).main).toEqual({ panes: [{ tabs, activeTabId: 'diagnostics' }], focusedPane: 0, splitRatio: 0.5 });
    expect(after()).toEqual(storedOf(store.getState()));
  });

  // U13a: a version-1 main.tabs is the strip it already is (it held one pane layout); an unknown session's tab is dropped.
  // P5 O6 M2: its bare ids, from before O6, read as the local machine's addresses. Session tabs (Binding 8): it is divided
  // among its sessions, and written back as version 3 for the build before spaces.
  it('reads a version-1 main.tabs as the strip it holds, divided among its sessions, and writes the stored forms back', async () => {
    const bare = (id: string) => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false });
    const tab = (id: string): TabRef => ({ id: `session:${at(id)}`, kind: 'session', appSessionId: at(id as AppSessionId), pinned: false });
    const diagnostics: TabRef = { id: 'diagnostics', kind: 'diagnostics', pinned: false };
    const v1 = {
      version: 1,
      panes: [
        { tabs: [bare('x1'), bare('y1'), diagnostics, bare('gone')], activeTabId: 'session:y1' },
        { tabs: [bare('new'), bare('x2')], activeTabId: 'session:new' },
      ],
      focusedPane: 0,
      splitRatio: 0.4,
      closedTabs: [{ id: 'file:/w/x.ts', kind: 'file', path: '/w/x.ts', line: null, appSessionId: null, pinned: false }],
    };
    const [x1, x2, y1, fresh] = ['x1', 'x2', 'y1', 'new'].map((id) => at(id as AppSessionId));
    const known = (id: AppSessionId) => [x1, x2, y1, fresh].includes(id); // `gone` is unknown
    const { store, hydrate, after } = setup({ 'main.tabs': v1 });
    await hydrate(known);
    const state = store.getState();
    expect([state.shown, state.recent]).toEqual([y1, [y1, x1, fresh, x2]]);
    expect(state.main).toEqual({
      panes: [{ tabs: [tab('y1'), diagnostics], activeTabId: tab('y1').id }],
      focusedPane: 0,
      splitRatio: 0.4,
      closedTabs: [{ tab: { id: `file:${TEST_MACHINE}:/w/x.ts`, kind: 'file', path: '/w/x.ts', line: null, appSessionId: null, machine: TEST_MACHINE, pinned: false }, place: 'main', pane: 0, index: null }],
    });
    for (const id of [x1, x2, fresh]) expect(tabsIn(state, id)).toEqual([`session:${id}`]);
    expect(stripIn(after()['main.tabs']).panes[0].tabs).toEqual([tab('y1'), diagnostics, tab('x1'), tab('new'), tab('x2')]);
    expect(after()['panelTools.surfaces']).toEqual(surfaceState({ [NO_PROJECT]: y1 }));
    // the next launch reads what was written as it is and writes nothing
    const again = over(after());
    await again.hydrate(known);
    expect(again.store.getState().main).toEqual(state.main);
    expect(again.store.getState().recent).toEqual(state.recent);
    vi.advanceTimersByTime(1000);
    expect(again.sets()).toEqual([]);
  });

  // P3-L (M3): the `artifact` tab kind is written to main.tabs and read back by the next launch as it was.
  it('writes an artifact tab and reads it back at the next launch, pinned and active, where the build before reads it too', async () => {
    const artifactId = '00000000-0000-4000-8000-000000000001';
    const { store, hydrate, after } = setup();
    await hydrate();
    store.getState().openTab({ kind: 'artifact', artifactId, machine: TEST_MACHINE });
    store.getState().togglePinned(`artifact:${TEST_MACHINE}:${artifactId}`);
    await vi.advanceTimersByTimeAsync(1000);
    const pane = { tabs: [{ id: `artifact:${TEST_MACHINE}:${artifactId}`, kind: 'artifact', artifactId, machine: TEST_MACHINE, pinned: true }], activeTabId: `artifact:${TEST_MACHINE}:${artifactId}` };
    expect(stripIn(after()['main.tabs']).panes[0]).toEqual(pane);
    const again = over(after());
    await again.hydrate();
    expect(again.store.getState().main).toEqual({ ...LAYOUT_DEFAULTS.main, panes: [pane] });
  });

  // P4-B3 (X37; its Decision Log 1): a floating split is written beside its ratio and comes back floating at the next
  // launch; docked again, the value is byte-identical to the one it floated from.
  it('writes a floating split, reads it back floating, and docks to the value it left', async () => {
    const artifactId = '00000000-0000-4000-8000-000000000001';
    const { store, hydrate, sets, after } = setup();
    await hydrate();
    store.getState().openSession(A);
    store.getState().openTab({ kind: 'artifact', artifactId, machine: TEST_MACHINE }, { pane: 'other' });
    store.getState().setSplitRatio(0.4);
    await vi.advanceTimersByTimeAsync(1000);
    const before = JSON.stringify(sets().filter(({ key }) => key === 'main.tabs').at(-1)!.value);
    store.getState().floatSplit(`session:${A}`);
    await vi.advanceTimersByTimeAsync(1000);
    expect(stripIn(after()['main.tabs'])).toMatchObject({ floating: { sessionTabId: `session:${A}` }, splitRatio: 0.4 });
    const again = over(after());
    await again.hydrate();
    expect(again.store.getState().main).toEqual(store.getState().main); // relaunch restores the float
    expect(again.store.getState().main.floating).toEqual({ sessionTabId: `session:${A}` });
    store.getState().dockSplit();
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.stringify(sets().filter(({ key }) => key === 'main.tabs').at(-1)!.value)).toBe(before);
  });

  // P4-B3x (P4 Decision Log 40): Expand's fold persists as its float does, so leaving Expand after a relaunch opens the
  // panel it folded; hydration keeps the rule between the two keys.
  describe('Expand’s fold of the right panel', () => {
    const artifactId = '00000000-0000-4000-8000-000000000001';
    const S = `session:${A}`;
    // What the build before spaces holds of it: that build's own two keys.
    const olderOf = (file: Record<string, unknown>) => older({ 'main.tabs': file['main.tabs'], regions: file.regions });
    const expanded = async () => {
      const { store, hydrate, after } = setup();
      await hydrate();
      store.getState().openSession(A);
      store.getState().openTab({ kind: 'artifact', artifactId, machine: TEST_MACHINE }, { pane: 'other' });
      await vi.advanceTimersByTimeAsync(1000);
      store.getState().floatSplit(S, { foldPanel: true });
      await vi.advanceTimersByTimeAsync(1000);
      return { file: after(), main: after()['main.tabs'] as LayoutMain, regions: after().regions as LayoutRegions, strip: store.getState().main };
    };

    it('writes the fold on the float and the folded panel, reads both back, and leaving Expand then opens the panel', async () => {
      const { file, main, regions, strip } = await expanded();
      expect(stripIn(main).floating).toEqual({ sessionTabId: S, foldedPanel: true });
      expect(regions.panel).toEqual({ ...LAYOUT_DEFAULTS.regions.panel, collapsed: true });
      const again = over(file);
      await again.hydrate();
      expect([again.store.getState().main, again.store.getState().regions]).toEqual([strip, regions]);
      expect(again.sets()).toEqual([]);
      again.store.getState().dockSplit();
      await vi.advanceTimersByTimeAsync(1000);
      expect((again.after().regions as LayoutRegions).panel).toEqual(LAYOUT_DEFAULTS.regions.panel);
      expect(stripIn(again.after()['main.tabs']).floating).toBeUndefined();
      // and from the build before spaces' own keys
      const first = over(olderOf(file));
      await first.hydrate();
      expect([first.store.getState().main, first.store.getState().regions]).toEqual([strip, regions]);
    });

    it('a stored fold whose float the reader drops (its session gone) opens the panel, both written back', async () => {
      const held = olderOf((await expanded()).file);
      const again = over(held);
      await again.hydrate(() => false);
      expect(again.store.getState().main.floating).toBeUndefined();
      expect(again.store.getState().regions.panel).toEqual(LAYOUT_DEFAULTS.regions.panel);
      expect(again.after()).toEqual(storedOf(again.store.getState()));
      // the owner closes the panel and quits with no tab change: the launch after keeps it closed
      const third = over(again.after());
      await third.hydrate(() => false);
      third.store.getState().setPanel({ collapsed: true });
      await vi.advanceTimersByTimeAsync(1000);
      const fourth = over(third.after());
      await fourth.hydrate(() => false);
      expect(fourth.store.getState().regions.panel.collapsed).toBe(true);
    });

    it('a panel opened and closed again before hydration lands drops the stored fold, so leaving Expand leaves it closed', async () => {
      const { file } = await expanded();
      for (const held of [file, olderOf(file)]) {
        const again = over(held);
        again.store.getState().setPanel({ maximized: true }); // Maximize, then the toggle, racing the first layout.get
        again.store.getState().setPanel({ collapsed: true });
        await again.hydrate();
        expect(again.store.getState().main.floating).toEqual({ sessionTabId: S });
        expect(again.after(), 'written back without the fold').toEqual(storedOf(again.store.getState()));
        expect(stripIn(again.after()['main.tabs']).floating).toEqual({ sessionTabId: S });
        again.store.getState().dockSplit();
        expect(again.store.getState().regions.panel.collapsed).toBe(true);
        // with its session gone the reader drops the float too, and the panel stays as the owner left it
        const gone = over(held);
        gone.store.getState().setPanel({ maximized: true });
        gone.store.getState().setPanel({ collapsed: true });
        await gone.hydrate(() => false);
        expect(gone.store.getState().regions.panel.collapsed).toBe(true);
      }
    });

    it('a stored fold beside an open panel is dropped, the float kept, and main.tabs written back', async () => {
      const { main } = await expanded();
      const again = setup({ 'main.tabs': clone(main) }); // regions at their default: the panel open
      await again.hydrate();
      expect(again.store.getState().main.floating).toEqual({ sessionTabId: S });
      expect(stripIn(again.after()['main.tabs']).floating).toEqual({ sessionTabId: S });
      again.store.getState().dockSplit();
      expect(again.store.getState().regions.panel).toEqual(LAYOUT_DEFAULTS.regions.panel);
    });
  });

  it('writes nothing for hydration alone when layout.json holds every key', async () => {
    const { hydrate, sets } = over(await ours());
    await hydrate();
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('beforeunload'));
    expect(sets()).toEqual([]);
  });

  it('a key that failed to read is not overwritten with its default', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = fakeClient({ 'layout.list': { keys: [] }, 'layout.get': ({ key }: { key: string }) => ({ value: key === 'regions' ? LAYOUT_DEFAULTS.regions : [] }), 'layout.commit': undefined });
    const store = createLayoutStore();
    await store.getState().hydrate(failingReads(fake.client, ['main.tabs']), () => true);
    // UX wave U8b: an empty listing is a first read, which waits for a launch whose every read answered
    expect(fake.invoked('layout.commit')).toEqual([]);
    error.mockRestore();
  });

  // Binding 7: what this build's first launch divided is stored whole or not at all. A read that did not answer keeps
  // hydration from writing; the person's next change then sends all of it, and never the key that was not read.
  it('after a read that failed, the next change writes every space at once, and nothing over the key not read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const page: TabRef = { id: `file:${TEST_MACHINE}:/w/b.md`, kind: 'file', path: '/w/b.md', line: null, appSessionId: B, machine: TEST_MACHINE, pinned: false };
    const chats = [A, B].map((id): TabRef => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false }));
    const list = { tabs: [{ id: 'files:1', toolId: 'files', pinned: false }], activeTabId: 'files:1' };
    const file = older({ 'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [...chats, page], activeTabId: chats[0].id }] }), [`panel.${A}`]: list });
    const fake = fakeClient({ 'layout.list': { keys: Object.keys(file) }, 'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }), 'layout.commit': undefined });
    const client = failingReads(fake.client, [`panel.${A}`]);
    const store = createLayoutStore();
    running.push(persistLayout(client, store));
    const hydrating = store.getState().hydrate(client, () => true);
    await vi.runAllTimersAsync();
    await hydrating;
    window.dispatchEvent(new Event('beforeunload'));
    const writes = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).map(({ entries }) => entries);
    expect(writes()).toEqual([]);
    store.getState().openSession(C);
    expect(writes()).toHaveLength(1);
    const left = applied(file, writes().flat());
    expect(left[`panel.${A}`]).toEqual(list);
    error.mockRestore();
    const next = over(left);
    await next.hydrate();
    expect(tabsIn(next.store.getState(), B)).toEqual([`session:${B}`, page.id]);
    expect(next.store.getState().panelBySession.get(A)?.tabs).toEqual(list.tabs); // read now, as a list the older build left
  });

  it('a hydration write that failed goes out again, whole, with the next change', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = older({ 'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [{ id: `session:${B}`, kind: 'session', appSessionId: B, pinned: false }, { id: `file:${TEST_MACHINE}:/w/b.md`, kind: 'file', path: '/w/b.md', line: null, appSessionId: B, machine: TEST_MACHINE, pinned: false }], activeTabId: `session:${B}` }] }) });
    const landed: Write[] = [];
    let full = true;
    const fake = fakeClient({ 'layout.list': { keys: Object.keys(file) }, 'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }) });
    const client = {
      ...fake.client,
      invoke: (name: string, input: { entries: Write[] }, ...rest: unknown[]) => {
        if (name !== 'layout.commit') return (fake.client.invoke as unknown as (...a: unknown[]) => Promise<unknown>)(name, input, ...rest);
        if (!full) landed.push(...input.entries);
        return Promise.resolve(full ? { ok: false, error: { code: 'internal', message: 'disk full' } } : { ok: true, value: undefined });
      },
    } as unknown as MawsBridge;
    const store = createLayoutStore();
    running.push(persistLayout(client, store));
    const hydrating = store.getState().hydrate(client, () => true);
    await vi.runAllTimersAsync();
    await hydrating;
    expect(error).toHaveBeenCalledExactlyOnceWith('[layout] layout.commit failed', { code: 'internal', message: 'disk full' });
    error.mockRestore();
    full = false;
    store.getState().setSidebar({ width: 250 });
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(applied(file, landed)).toEqual(storedOf(store.getState()));
  });

  it('sends only the changed key, 250 ms after its last change', async () => {
    const { store, hydrate, sets } = over(await ours());
    await hydrate();
    store.getState().setSidebar({ width: 260 });
    vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS - 50);
    store.getState().setSidebar({ width: 250 });
    vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS - 1);
    expect(sets()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sets()).toEqual([{ key: 'regions', value: { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, width: 250 } } }]);
  });

  it('opening Overview restores and persists only the column, with the normal write delay', async () => {
    const regions = { ...LAYOUT_DEFAULTS.regions, panel: { width: 444, collapsed: false, maximized: true, floating: false } };
    const tab = { id: 'files:pinned', toolId: 'files', pinned: true };
    const { store, hydrate, sets, commits } = over(await ours({ regions, 'panel.pinned': [tab], 'panelTools.activeNoSession': { version: 1, activeTabId: tab.id } }));
    await hydrate();
    store.getState().setOverviewOpen(true);
    vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS - 1);
    expect(sets()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(commits().map((keys) => [...keys].sort())).toEqual([['regions', 'space.@home']]); // the column is the space's, and the older build's
    expect(valuesOf(sets(), 'regions')).toEqual([{ ...regions, panel: { ...regions.panel, maximized: false } }]);
    store.getState().setOverviewOpen(false);
    store.getState().setOverviewOpen(true);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(commits()).toHaveLength(1); // open/close stays transient when no region needs restoring
  });

  // Binding 7: an interrupted write leaves the last complete state, so all of a moment goes out in one write of the file.
  it('writes everything a stretch of changes touched in one write, 250 ms after the last of them', async () => {
    const { store, hydrate, commits, after } = over(await ours());
    await hydrate();
    store.getState().setPanel({ collapsed: true });
    vi.advanceTimersByTime(200);
    store.getState().openTab({ kind: 'diagnostics' });
    vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS - 1);
    expect(commits()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(commits().map((keys) => [...keys].sort())).toEqual([['main.tabs', 'regions', 'space.@home', 'spaces.projected']]);
    expect(after()).toEqual(storedOf(store.getState()));
  });

  it('writes the global pins and a session’s own panel tabs to their keys', async () => {
    const { store, hydrate, sets, commits } = over(await ours({ [`panel.${A}`]: { tabs: [{ id: 't1', toolId: 'files', pinned: false }], activeTabId: 't1' } }));
    await hydrate((id) => id === A);
    store.getState().setPanelTabPinned(A, 't1', true);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(commits()).toHaveLength(1);
    expect(valuesOf(sets(), 'panel.pinned')).toEqual([[{ id: 't1', toolId: 'files', pinned: true }]]);
    expect(valuesOf(sets(), `panel.${A}`)).toEqual([{ tabs: [], activeTabId: 't1' }]);
    expect((valuesOf(sets(), 'spaces')[0] as { pins: unknown }).pins).toEqual({ main: [], side: [{ id: 't1', toolId: 'files', pinned: true }] });
  });

  it('drops a pending write of a removed session’s keys, and takes the keys out', async () => {
    const { store, hydrate, sets, after } = over(await ours({ [`panel.${A}`]: { tabs: [{ id: 't1', toolId: 'files', pinned: false }], activeTabId: 't1' } }));
    await hydrate((id) => id === A);
    store.getState().updatePanelTabs(A, (refs) => [...refs, { id: 't2', toolId: 'terminal', pinned: false }]);
    store.getState().dropSession(A); // session.removed before the write went out
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('beforeunload'));
    expect([...valuesOf(sets(), `panel.${A}`), ...valuesOf(sets(), `space.${A}`)]).toEqual([null, null]);
    expect(Object.keys(after()).filter((key) => key.includes(A))).toEqual([]);
  });

  it('flushes a pending write on beforeunload', async () => {
    const { store, hydrate, sets } = over(await ours());
    await hydrate();
    store.getState().setSidebar({ collapsed: true });
    window.dispatchEvent(new Event('beforeunload'));
    expect(sets().map((s) => s.key)).toEqual(['regions']);
    vi.advanceTimersByTime(1000);
    expect(sets()).toHaveLength(1); // flushed, not written twice
  });

  // P4-B3 (M3): the pin selection while no session is in view was transient (no key held it), so a pinned tab selected
  // with no session came back as the Session overview at a relaunch (tracker row 290). It has a key of its own now.
  it('writes the no-session selection to its own key and reads it back among the pins', async () => {
    const pins = [{ id: 'p1', toolId: 'terminal', pinned: true }, { id: 'p2', toolId: 'files', pinned: true }];
    const { store, hydrate, sets, after } = over(await ours({ 'panel.pinned': pins }));
    await hydrate();
    store.getState().showSurfaceTab(null, 'p2'); // UX wave U8b: the act that shows a pin with no session
    vi.advanceTimersByTime(1000);
    expect(valuesOf(sets(), 'panelTools.activeNoSession')).toEqual([{ version: 1, activeTabId: 'p2' }]);
    expect(valuesOf(sets(), 'panelTools.surfaces')).toEqual([{ ...surfaceState(), stacks: { '@none': ['p2'] } }]);
    const again = over(after());
    await again.hydrate();
    expect(again.store.getState().panelActiveNoSession).toBe('p2');
    vi.advanceTimersByTime(1000);
    expect(again.sets()).toEqual([]);
    // a selection naming no pin any more (or a malformed value) reads as none
    for (const stored of [{ version: 1, activeTabId: 'gone' }, { activeTabId: 'p2' }]) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const stale = setup({ 'panel.pinned': pins, 'panelTools.activeNoSession': stored });
      await stale.hydrate();
      expect(stale.store.getState().panelActiveNoSession).toBeNull();
      warn.mockRestore();
    }
  });

  it('flushes on stop and then stops listening', async () => {
    const { store, hydrate, sets, stop } = over(await ours());
    await hydrate();
    store.getState().setSidebar({ width: 222 });
    stop();
    expect(sets()).toHaveLength(1);
    store.getState().setSidebar({ width: 333 });
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('beforeunload'));
    expect(sets()).toHaveLength(1);
  });
});

// P4-B3 (M3; its Decision Log 22, X5 as amended): what a panel tool persists of a tab (the Artifacts tool's record) in
// `panelTools.params`, kept for the panel tabs that exist.
describe('panel tools’ params', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const pin = { id: 'artifacts:pinned01', toolId: 'artifacts', pinned: true };
  const own = { id: 'artifacts:session1', toolId: 'artifacts', pinned: false };

  it('writes a tab’s params to their keys, a null clearing them, and reads them back at the next launch', async () => {
    const { store, hydrate, after } = over(await ours({ 'panel.pinned': [pin], [`panel.${A}`]: { tabs: [own], activeTabId: own.id } }));
    await hydrate((id) => id === A);
    store.getState().setPanelParams(pin.id, { target: 'x' });
    store.getState().setPanelParams(own.id, { target: 'y' });
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    // each with what holds its tab, and all of them for the build before spaces
    const params = { [pin.id]: { target: 'x' }, [own.id]: { target: 'y' } };
    expect(after()).toMatchObject({ [`space.${A}`]: { params: { [own.id]: { target: 'y' } } }, spaces: { params: { [pin.id]: { target: 'x' } } }, 'panelTools.params': { version: 1, params } });
    const again = over(after());
    await again.hydrate((id) => id === A);
    expect(again.store.getState().panelParams).toEqual(params);
    store.getState().setPanelParams(own.id, null);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(after()['panelTools.params']).toEqual({ version: 1, params: { [pin.id]: { target: 'x' } } });
    expect(after()[`space.${A}`]).toMatchObject({ params: {} });
  });

  it('writes nothing for params equal to the ones held', async () => {
    const { store, hydrate, sets } = over(await ours({ 'panel.pinned': [pin], 'panelTools.params': { version: 1, params: { [pin.id]: { target: 'x' } } } }));
    await hydrate();
    const held = store.getState().panelParams;
    store.getState().setPanelParams(pin.id, { target: 'x' });
    store.getState().setPanelParams('artifacts:never-01', null);
    expect(store.getState().panelParams).toBe(held);
    vi.advanceTimersByTime(1000);
    expect(sets()).toEqual([]);
  });

  it('keeps only the params of panel tabs that exist, at hydration and at each write; the tab written is kept before its ref lands', async () => {
    const stored = { version: 1, params: { [pin.id]: { target: 'x' }, [own.id]: { target: 'y' }, 'artifacts:closed01': { target: 'z' } } };
    // B's list is not read (an unknown session), so its tab's params go with the closed tab's
    const { store, hydrate, after } = setup({ 'panel.pinned': [pin], [`panel.${B}`]: { tabs: [own], activeTabId: null }, 'panelTools.params': stored });
    await hydrate((id) => id === A);
    expect(store.getState().panelParams).toEqual({ [pin.id]: { target: 'x' } });
    expect(after()['panelTools.params']).toEqual({ version: 1, params: { [pin.id]: { target: 'x' } } });
    store.getState().setPanelTabs(null, { tabs: [], activeTabId: null }); // the pin closed
    store.getState().setPanelParams('artifacts:new00001', { target: 'w' }); // a tab whose instance exists before its ref is written
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(store.getState().panelParams).toEqual({ 'artifacts:new00001': { target: 'w' } });
    expect(after()['panelTools.params']).toEqual({ version: 1, params: {} }); // written beside the tab, and not without it
    store.getState().placeTab(null, { id: 'artifacts:new00001', kind: 'tool', toolId: 'artifacts', pinned: false }, { place: 'side' }, true);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(after()['space.@home']).toMatchObject({ params: { 'artifacts:new00001': { target: 'w' } } });
  });

  it('reads an invalid value as no params', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, hydrate } = setup({ 'panel.pinned': [pin], 'panelTools.params': { params: { [pin.id]: { target: 'x' } } } });
    await hydrate();
    expect(store.getState().panelParams).toEqual({});
    expect(warn.mock.calls.map(([line]) => line)).toEqual(['[layout] panelTools.params is not a valid value; using the default']);
    warn.mockRestore();
  });
});

// P4-B3 (M3; its Decision Log 23, tracker row 126): a stored main.tabs the reader rewrote (a tab of an unknown or retired
// kind dropped, a deliverable tab converted) is written back once at hydration, so the next launch reads it unchanged
// and warns nothing.
describe('the reader’s write-back of main.tabs', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const session = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
  const stored = (tabs: unknown[], closedTabs: unknown[] = []) => ({ version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { ...EMPTY_TAB_SET, panes: [{ tabs, activeTabId: session.id }] } }, closedTabs });

  it.each([
    ['a later build’s kind', stored([session, { id: 'canvas:1', kind: 'canvas', pinned: false }]), 1],
    ['a retired kind', stored([session], [{ id: 'overview', kind: 'overview', pinned: true }]), 0],
    // a deliverable tab is older than version 3, so it is stored with bare ids
    ['a deliverable tab', { version: 2, current: NO_PROJECT, sets: { [NO_PROJECT]: { ...EMPTY_TAB_SET, panes: [{ tabs: [{ ...session, id: 'session:app-a', appSessionId: 'app-a' }, { id: 'deliverable:app-a:d1', kind: 'deliverable', appSessionId: 'app-a', deliverableId: 'd1', pinned: false }], activeTabId: 'session:app-a' }] } }, closedTabs: [] }, 0],
  ])('rewrites %s once; the next launch reads what was written unchanged, warning nothing', async (_, value, warnings) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, hydrate, sets, after } = setup({ 'main.tabs': value });
    await hydrate((id) => id === A);
    expect(warn).toHaveBeenCalledTimes(warnings);
    vi.advanceTimersByTime(1000);
    expect(valuesOf(sets(), 'main.tabs')).toEqual([storedMain(store.getState().main)]);
    expect(tabsIn(store.getState(), A)).toContain(session.id);
    expect(valuesOf(sets(), 'panelTools.surfaces')).toEqual([surfaceState({ [NO_PROJECT]: A })]);
    warn.mockClear();
    const again = over(after());
    await again.hydrate((id) => id === A);
    vi.advanceTimersByTime(1000);
    expect(again.sets()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('writes nothing for a value the reader keeps, whatever order its keys were written in', async () => {
    const value = stored([{ pinned: true, appSessionId: A, kind: 'session', id: session.id }]);
    const reordered = { closedTabs: [], sets: { [NO_PROJECT]: { splitRatio: 0.5, focusedPane: 0, panes: value.sets[NO_PROJECT].panes } }, current: NO_PROJECT, version: 3 };
    const { hydrate, sets } = over({ ...(await ours({ 'main.tabs': value })), 'main.tabs': reordered });
    await hydrate((id) => id === A);
    vi.advanceTimersByTime(1000);
    expect(sets()).toEqual([]);
  });

  it('never writes the default over a value it could not read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, hydrate, sets } = setup({ 'main.tabs': stored([{ ...session, pinned: 'yes' }]) });
    await hydrate((id) => id === A);
    vi.advanceTimersByTime(1000);
    expect(valuesOf(sets(), 'main.tabs')).toEqual([]);
    store.getState().openSession(A); // the next change of it does replace it
    expect(valuesOf(sets(), 'main.tabs')).toEqual([storedMain(store.getState().main)]);
    warn.mockRestore();
  });
});

// P5 O6 M2 (OX2; acceptance 4's unit half): a layout.json written before O6 holds bare ids, every one the local
// machine's. It reads lifted, the store holds addresses, and every lifted key is written back once at its current version
// (a bare panel key under its address, the bare key deleted), so the launch after reads it unchanged and writes nothing.
describe('a layout written before O6', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });

  it('reads lifted, writes each key back once at its address, and the next launch writes nothing', async () => {
    const X = at('proj-x' as ProjectId);
    const file = { id: 'file:/w/x.ts', kind: 'file', path: '/w/x.ts', line: 3, appSessionId: 'app-a', pinned: true };
    const held = {
      'main.tabs': {
        version: 2,
        current: 'proj-x',
        sets: { 'proj-x': { panes: [{ tabs: [file, { id: 'session:app-a', kind: 'session', appSessionId: 'app-a', pinned: false }], activeTabId: 'session:app-a' }], focusedPane: 0, splitRatio: 0.5 } },
        closedTabs: [],
      },
      regions: { ...LAYOUT_DEFAULTS.regions, version: 4, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, expandedProjects: ['proj-x', 'other'] } },
      'panelTools.surfaces': { version: 1, stacks: { 'app-a': ['files:1'] }, pinnedTools: [], contexts: { 'proj-x': 'app-a' } },
      'panel.app-a': { tabs: [{ id: 'files:1', toolId: 'files', pinned: false }], activeTabId: 'files:1' },
    };
    const { store, hydrate, commits, after } = setup(held);
    await hydrate((id) => id === A);
    vi.advanceTimersByTime(1000);
    const fileTab = { ...file, id: `file:${TEST_MACHINE}:/w/x.ts`, appSessionId: A, machine: TEST_MACHINE };
    // U13a: its one project-keyed set is the strip, written in the stored form, its remembered session under `none`
    const main = { panes: [{ tabs: [fileTab, { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false }], activeTabId: `session:${A}` }], focusedPane: 0, splitRatio: 0.5, closedTabs: [] } as Strip;
    expect(store.getState().main).toEqual(main);
    expect(store.getState().regions.sidebar.expandedProjects).toEqual([X, `machine:${TEST_MACHINE}`]); // P5 O6 M5: the machine's own row
    expect(store.getState().panelBySession.get(A)).toEqual(held['panel.app-a']);
    expect(commits()).toHaveLength(1);
    expect(after()).toMatchObject({
      'main.tabs': storedMain(main),
      regions: { ...held.regions, version: 5, sidebar: { ...held.regions.sidebar, expandedProjects: [X, `machine:${TEST_MACHINE}`] } },
      'panelTools.surfaces': { version: 2, stacks: { [A]: ['files:1'] }, pinnedTools: [], contexts: { [NO_PROJECT]: A } },
      [`panel.${A}`]: held['panel.app-a'],
    });
    expect(Object.keys(after())).not.toContain('panel.app-a'); // gone in the write that put it under its address
    expect(after()).toEqual(storedOf(store.getState()));
    const again = over(after());
    await again.hydrate((id) => id === A);
    vi.advanceTimersByTime(1000);
    expect(again.store.getState().main).toEqual(main);
    expect(again.sets()).toEqual([]);
  });
});

describe('panel tabs from the host', () => {
  it('splits the pinned refs into panel.pinned and the rest into the session’s own key', () => {
    const store = createLayoutStore();
    store.getState().setPanelTabs(A, {
      tabs: [
        { id: 'p', toolId: 'terminal', pinned: true },
        { id: 'o', toolId: 'files', pinned: false },
      ],
      activeTabId: 'o',
    });
    expect(store.getState().panelPinned).toEqual([{ id: 'p', toolId: 'terminal', pinned: true }]);
    // UX wave U8b (M2): the write maintains the refs; what is in view is chosen by `showSurfaceTab` alone
    expect(store.getState().panelBySession.get(A)).toEqual({ tabs: [{ id: 'o', toolId: 'files', pinned: false }], activeTabId: null });
    expect(store.getState().effectivePanelTabs(A).map((t) => t.id)).toEqual(['p', 'o']);
  });

  it('with no session keeps the pins and a transient selection among them', () => {
    const store = createLayoutStore();
    const p1 = { id: 'p1', toolId: 'terminal', pinned: true };
    const p2 = { id: 'p2', toolId: 'files', pinned: true };
    store.getState().setPanelTabs(null, { tabs: [p1, p2], activeTabId: 'p2' });
    store.getState().showSurfaceTab(null, 'p2'); // UX wave U8b: the write chooses nothing
    expect(store.getState().panelActiveNoSession).toBe('p2');
    store.getState().setPanelTabs(null, { tabs: [p1, p2, { id: 'o', toolId: 'x', pinned: false }], activeTabId: 'o' });
    expect(store.getState().panelActiveNoSession).toBe('p2'); // the write chooses nothing
  });

  it('revalidates the no-session selection whenever the pins change', () => {
    const store = createLayoutStore();
    const pin = (id: string) => ({ id, toolId: 'files', pinned: true });
    store.getState().setPanelTabs(null, { tabs: [pin('p1'), pin('p2'), pin('p3')], activeTabId: 'p2' });
    store.getState().showSurfaceTab(null, 'p2'); // UX wave U8b: the write chooses nothing
    // Unpinned from a session's panel: p2 leaves the pins, and its right neighbour takes the selection.
    store.getState().setPanelTabPinned(A, 'p2', false);
    expect(store.getState().panelPinned.map((t) => t.id)).toEqual(['p1', 'p3']);
    expect(store.getState().panelActiveNoSession).toBe('p3');
    store.getState().setPanelTabPinned(A, 'p3', false);
    expect(store.getState().panelActiveNoSession).toBe('p1'); // no right neighbour: the last remaining pin
    store.getState().setPanelTabPinned(A, 'p1', false);
    expect(store.getState().panelActiveNoSession).toBeNull();
  });

  it('with no session files the pins as shown everywhere and the rest as the home space’s own', () => {
    const store = createLayoutStore();
    store.getState().setPanelTabs(null, { tabs: [{ id: 'p', toolId: 'terminal', pinned: true }, { id: 'o', toolId: 'files', pinned: false }, { id: 'o2', toolId: 'review', pinned: false }], activeTabId: 'p' });
    expect(store.getState().panelPinned.map((t) => t.id)).toEqual(['p']);
    // Binding 3: its main area is not empty while it holds a tab, so one of the two stands there
    expect([tabsIn(store.getState(), HOME), store.getState().panelHome.map((t) => t.id)]).toEqual([['o'], ['o2']]);
    expect(store.getState().panelBySession.size).toBe(0);
    store.getState().openSession(A); // and no session is shown them
    expect(store.getState().effectivePanelTabs(A).map((t) => t.id)).toEqual(['p']);
  });
});

// C8's eleventh ask: a session's panel refs read and written while another session, or none, is on screen.
describe('panel tabs of a session not on screen', () => {
  const terminal = { id: 'term-1', toolId: 'terminal', pinned: false };
  const files = { id: 'files-1', toolId: 'files', pinned: false };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });

  it('adds a ref to session A while B is shown, persists it to panel.<A>, and reads it back after switching to A', async () => {
    const { store, hydrate, sets } = over(await ours({ [`panel.${A}`]: { tabs: [files], activeTabId: 'files-1' } }));
    await hydrate((id) => id === A || id === B);
    store.getState().openSession(B);
    store.getState().updatePanelTabs(A, (refs) => [...refs, terminal]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(sets().filter((s) => s.key.startsWith('panel.') && s.value !== null)).toEqual([{ key: `panel.${A}`, value: { tabs: [files, terminal], activeTabId: 'files-1' } }]);
    expect(store.getState().panelTabsOf(B)).toEqual([]);
    store.getState().openSession(A);
    expect(store.getState().panelTabsOf(A)).toEqual([files, terminal]);
    expect(store.getState().effectivePanelTabs(A)).toEqual([files, terminal]);
  });

  it('reads the pins first and files a pinned ref to panel.pinned, with no session on screen', async () => {
    const pin = { id: 'p1', toolId: 'review', pinned: true };
    const { store, hydrate, sets } = over(await ours({ 'panel.pinned': [pin] }));
    await hydrate();
    let given: unknown = null;
    store.getState().updatePanelTabs(A, (refs) => {
      given = refs;
      return [...refs, { ...terminal, pinned: true }, files];
    });
    expect(given).toEqual([pin]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(valuesOf(sets(), 'panel.pinned')).toEqual([[pin, { ...terminal, pinned: true }]]);
    expect(valuesOf(sets(), `panel.${A}`)).toEqual([{ tabs: [files], activeTabId: null }]);
    expect(store.getState().panelTabsOf(B).map((t) => t.id)).toEqual(['p1', 'term-1']); // a pin shows for every session
  });

  it('shows a tab it is asked to, keeps a surviving selection, and moves a removed one to its neighbour', () => {
    const store = createLayoutStore();
    store.getState().updatePanelTabs(A, () => [files, terminal], { activate: 'term-1' });
    expect(store.getState().panelBySession.get(A)?.activeTabId).toBe('term-1');
    store.getState().updatePanelTabs(A, (refs) => [...refs, { id: 'x', toolId: 'x', pinned: false }]);
    expect(store.getState().panelBySession.get(A)?.activeTabId).toBe('term-1');
    store.getState().updatePanelTabs(A, (refs) => refs.filter((t) => t.id !== 'term-1'));
    expect(store.getState().panelBySession.get(A)?.activeTabId).toBe('x');
  });

  it('revalidates the no-session pin selection when it drops a pin', () => {
    const store = createLayoutStore();
    const pin = (id: string) => ({ id, toolId: 'files', pinned: true });
    store.getState().setPanelTabs(null, { tabs: [pin('p1'), pin('p2'), pin('p3')], activeTabId: 'p2' });
    store.getState().showSurfaceTab(null, 'p2'); // UX wave U8b: the write chooses nothing
    store.getState().updatePanelTabs(A, (refs) => refs.filter((t) => t.id !== 'p2'));
    expect(store.getState().panelPinned.map((t) => t.id)).toEqual(['p1', 'p3']);
    expect(store.getState().panelActiveNoSession).toBe('p3');
  });
});

// P5 O6 M4: main deletes the keys of its own removed session; another machine's session's are the page's to delete.
describe('the keys of a removed session, another machine’s too', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const own = { id: 'files:1', toolId: 'files', pinned: false };

  it('deletes a session’s keys once it leaves the layout, whichever machine it is on, and no other’s', async () => {
    const onB = addressOf(OTHER_MACHINE, 'app-b' as AppSessionId);
    const list = { tabs: [own], activeTabId: own.id };
    const { store, hydrate, after } = over(await ours({ [`panel.${A}`]: list, [`panel.${C}`]: list, [`panel.${onB}`]: list }));
    await hydrate();
    expect(store.getState().panelBySession.has(onB)).toBe(true);
    store.getState().dropSession(onB);
    store.getState().dropSession(A);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(Object.keys(after()).filter((key) => /^(panel|space)\./.test(key) && key !== 'panel.pinned').sort()).toEqual([`panel.${C}`, `space.${C}`].sort());
  });
});

// UX wave U8b (docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md, M1; Interfaces §A, §G): a profile build F
// wrote, read by this build the first time and again.
describe('the side column’s first read of a profile', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const pin = { id: 'terminal:ffff0001', toolId: 'terminal', pinned: true };
  const files = { id: 'files:ffff0002', toolId: 'files', pinned: false };
  const info = { id: 'session-info:ffff0003', toolId: 'session-info', pinned: false };
  const review = { id: 'review:ffff0004', toolId: 'review', pinned: false };
  const t1 = { id: 'terminal:ffff0005', toolId: 'terminal', pinned: false };
  const t2 = { id: 'terminal:ffff0006', toolId: 'terminal', pinned: false };
  const pane = { id: 'plugin-pane:ffff0007', toolId: 'plugin-pane', pinned: false }; // its plugin not loaded yet
  const multiInstance = (toolId: string) => (toolId === 'plugin-pane' ? undefined : toolId === 'terminal');
  const fixed = { regions: LAYOUT_DEFAULTS.regions, 'main.tabs': storedMain(LAYOUT_DEFAULTS.main), 'panel.pinned': [] };

  // A launch over `file`, each key of `failing` failing its `layout.get` (and `layout.list` its listing); `during` acts on
  // the store while the reads are pending; `after()` is layout.json as its writes left it.
  async function launch(file: Record<string, unknown>, failing: readonly string[] = [], during?: (store: Store) => void) {
    const fake = fakeClient({
      'layout.list': { keys: Object.keys(file) },
      'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }),
      'layout.commit': undefined,
    });
    const client = failingReads(fake.client, failing);
    const store = createLayoutStore();
    const stop = persistLayout(client, store);
    running.push(stop);
    const hydrating = store.getState().hydrate(client, () => true, { multiInstance });
    during?.(store);
    await vi.runAllTimersAsync();
    await hydrating;
    const sets = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).flatMap(({ entries }) => entries);
    const after = () => applied(file, sets());
    return { store, sets, after };
  }

  // UX wave U7b (Interfaces §G): no page means no key, so a first read never writes `destination`.
  it('a first read of a profile that holds no destination writes the three keys of the side column and not this one', async () => {
    const { sets } = await launch(fixed);
    expect(sets().map((write) => write.key)).toEqual(expect.arrayContaining(['cards.open', 'panelTools.groups', 'panelTools.widths']));
    expect(sets().map((write) => write.key)).not.toContain('destination');
  });

  it('reads F’s two stacked surfaces as two groups and drops the tabs F never closed, the pins and terminals kept', async () => {
    const f = {
      ...fixed,
      'panel.pinned': [pin],
      [`panel.${A}`]: { tabs: [files, info, review, t1, t2, pane], activeTabId: review.id },
      'panelTools.surfaces': { version: 2, stacks: { [A]: [files.id, review.id] }, pinnedTools: [], contexts: {} },
    };
    const first = await launch(f);
    const state = first.store.getState();
    expect(state.effectivePanelTabs(A)).toEqual([pin, files, review, t1, t2, pane]);
    expect(sideGroups(state, A)).toMatchObject({ upper: { shown: files }, lower: { tabs: [review], shown: review }, hidden: false });
    expect(valuesOf(first.sets(), `panel.${A}`)).toMatchObject([{ tabs: [files, review, t1, t2, pane] }]);
    expect(valuesOf(first.sets(), 'panel.pinned')).toEqual([]); // as it was
    // a second launch is not a first read: nothing is pruned, nothing written
    const again = await launch(first.after());
    expect(again.store.getState().effectivePanelTabs(A)).toEqual([pin, files, review, t1, t2, pane]);
    expect(again.sets()).toEqual([]);
    // a pruned tool opened again on purpose is a tab again, and stays one
    again.store.getState().setPanelTabs(A, { tabs: [...again.store.getState().effectivePanelTabs(A), info], activeTabId: info.id });
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const third = await launch(again.after());
    expect(third.store.getState().effectivePanelTabs(A)).toContainEqual(info);
  });

  // The first read prunes and marks the profile for good, so it waits for a launch at which every read answered (Decision
  // Log 3): a failed read's fallback would make a scope look as if it held less than it does.
  // A profile F wrote: Files above and Review below in A, a tab F never closed (Session info), a width, params, and A's
  // session shown in main (so hydration learns a surface context, a reason to write `panelTools.surfaces`).
  const own = { tabs: [files, info, review, t1], activeTabId: review.id };
  const shown: TabRef = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
  const profile = {
    ...fixed,
    regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, width: 512 } },
    'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [shown], activeTabId: shown.id }] }),
    'panel.pinned': [pin],
    [`panel.${A}`]: own,
    'panelTools.surfaces': { version: 2, stacks: { [A]: [files.id, review.id] }, pinnedTools: [], contexts: {} },
    'panelTools.params': { version: 1, params: { [info.id]: { kept: 'invented' }, [files.id]: { root: 'invented' } } },
  };
  const keys = (sets: { key: string }[]) => sets.map((write) => write.key);
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  it.each(['panelTools.surfaces', 'panel.pinned', `panel.${A}`, 'panelTools.params', 'regions'])('waits while the read of %s fails: nothing pruned, nothing marked; the next launch reads it first', async (key) => {
    const error = quiet();
    const failed = await launch(profile, [key]);
    expect(error).toHaveBeenCalledWith(`[layout] layout.get ${key} failed`, expect.anything());
    error.mockRestore();
    if (key !== `panel.${A}`) expect(failed.store.getState().panelBySession.get(A)?.tabs).toEqual([files, info, review, t1]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(failed.sets().map((write) => write.key)).not.toContain('panelTools.groups');
    expect(failed.sets().map((write) => write.key)).not.toContain(`panel.${A}`);
    expect(failed.sets().map((write) => write.key)).not.toContain('panelTools.params');
    expect(failed.sets().map((write) => write.key)).not.toContain('panelTools.widths');
    expect(failed.sets().map((write) => write.key)).not.toContain(key); // hydration writes no default over a value it could not read
    expect(failed.after()).toMatchObject({ [`panel.${A}`]: own, 'panelTools.params': profile['panelTools.params'] });
    const next = await launch(failed.after());
    expect(next.store.getState().effectivePanelTabs(A)).toEqual([pin, files, review, t1]);
    expect(sideGroups(next.store.getState(), A)).toMatchObject({ upper: { shown: files }, lower: { tabs: [review], shown: review }, hidden: false });
    expect(next.after()).toMatchObject({ 'panelTools.groups': { version: 1, lower: {} }, 'panelTools.widths': { version: 1, wide: 512, narrow: null } });
  });

  it('waits while the listing fails, writing nothing over the keys it could not read; the next launch reads it first', async () => {
    const error = quiet();
    const failed = await launch(profile, ['layout.list']);
    error.mockRestore();
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    for (const key of ['panelTools.surfaces', 'panelTools.groups', 'panelTools.params', 'panelTools.widths', 'cards.open', `panel.${A}`]) expect(keys(failed.sets())).not.toContain(key);
    expect(failed.after()).toMatchObject({ 'panelTools.surfaces': profile['panelTools.surfaces'], [`panel.${A}`]: own });
    const next = await launch(failed.after());
    expect(next.store.getState().effectivePanelTabs(A)).toEqual([pin, files, review, t1]);
    expect(sideGroups(next.store.getState(), A)).toMatchObject({ upper: { shown: files }, lower: { tabs: [review], shown: review }, hidden: false });
  });

  // After a deferred first read, this build's first write of the side column's state marks the profile (Decision Log 3):
  // from then on it may hold tabs this build showed, which no later prune may take.
  const extra = { id: 'browser:ffff0008', toolId: 'browser', pinned: false };
  it.each([
    ['one group', 'panelTools.surfaces'],
    ['two groups', 'panelTools.params'],
  ])('a deferred first read, then a tab opened, shown and left, keeps every tab at the next launch: %s', async (_, failing) => {
    const error = quiet();
    const failed = await launch(profile, [failing]);
    error.mockRestore();
    const store = failed.store;
    expect(sideGroups(store.getState(), A).lower !== null).toBe(failing === 'panelTools.params');
    const before = sideGroups(store.getState(), A).upper.shown!;
    store.getState().updatePanelTabs(A, (refs) => [...refs, extra]); // added without being brought into view
    store.getState().showSurfaceTab(A, extra.id);
    store.getState().showSurfaceTab(A, before.id);
    window.dispatchEvent(new Event('beforeunload'));
    expect(failed.after()).toMatchObject({ 'panelTools.groups': { version: 1 } });
    const next = await launch(failed.after());
    expect(next.store.getState().panelBySession.get(A)?.tabs).toEqual([files, info, review, t1, extra]);
    expect(keys(next.sets())).not.toContain(`panel.${A}`);
    expect(next.store.getState().panelParams, 'the params that were not read are read now').toMatchObject(profile['panelTools.params'].params);
  });

  it('a deferred first read, then a pin, prunes nothing at the next launch', async () => {
    const error = quiet();
    const failed = await launch(profile, ['panelTools.surfaces']);
    error.mockRestore();
    failed.store.getState().setPanelTabPinned(A, files.id, true);
    window.dispatchEvent(new Event('beforeunload'));
    expect(failed.after()).toMatchObject({ 'panelTools.groups': { version: 1 } });
    const next = await launch(failed.after());
    expect(next.store.getState().effectivePanelTabs(A)).toEqual(expect.arrayContaining([info, review, t1]));
    expect(next.store.getState().panelPinned.map((tab) => tab.id)).toContain(files.id);
  });

  it('writes back the params without the tabs the first read dropped', async () => {
    const f = {
      ...fixed,
      [`panel.${A}`]: { tabs: [files, info, review], activeTabId: files.id },
      'panelTools.surfaces': { version: 2, stacks: { [A]: [files.id] }, pinnedTools: [], contexts: {} },
      'panelTools.params': { version: 1, params: { [info.id]: { kept: 'invented' }, [files.id]: { root: 'invented' } } },
    };
    const first = await launch(f);
    expect(first.store.getState().effectivePanelTabs(A)).toEqual([files]);
    expect(first.after()['panelTools.params']).toEqual({ version: 1, params: { [files.id]: { root: 'invented' } } });
    const again = await launch(first.after());
    expect(again.sets()).toEqual([]);
  });

  // The branch review's finding 2 (root UC-14: a first read loses nothing): F's two stacked surfaces, and an act that
  // hides A's column while the reads are pending. The prune judges what was stored; the act is replayed after it.
  const stacked = {
    ...fixed,
    'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [shown], activeTabId: shown.id }] }),
    [`panel.${A}`]: { tabs: [files, review], activeTabId: review.id },
    'panelTools.surfaces': { version: 2, stacks: { [A]: [files.id, review.id] }, pinnedTools: [], contexts: {} },
  };
  it.each([
    ['openSession, then hideSurfaces', (store: Store) => { store.getState().openSession(A); store.getState().hideSurfaces(A); }],
    ['hideSurfaces, then openSession', (store: Store) => { store.getState().hideSurfaces(A); store.getState().openSession(A); }],
  ])('UC-14: a first read keeps every tab it would keep without an act, when %s land while the reads are pending', async (_, acts) => {
    const first = await launch(stacked, [], acts);
    expect(first.store.getState().panelBySession.get(A)?.tabs).toEqual([files, review]);
    expect(sideGroups(first.store.getState(), A).hidden).toBe(true); // the act holds
    window.dispatchEvent(new Event('beforeunload'));
    const lists = first.sets().filter((write) => write.key === `panel.${A}` && write.value !== null);
    for (const write of lists) expect((write.value as { tabs: unknown[] }).tabs).toContainEqual(files);
    for (const write of first.sets()) expect(write.value === null || (buildFSchemaOf(write.key)?.safeParse(write.value).success ?? true), write.key).toBe(true);
    const next = await launch(first.after());
    expect(next.store.getState().panelBySession.get(A)?.tabs).toEqual([files, review]);
  });

  // The branch review's finding 3: a card opened or folded while the reads are pending is replayed over the stored folds
  // and written, as an early act on the side column is.
  it.each([
    ['Context opened', (store: Store) => store.getState().setCardOpen('context', true), ['environment', 'context']],
    ['Environment folded', (store: Store) => store.getState().setCardOpen('environment', false), []],
  ] as const)('a card fold made while the reads are pending holds after hydration and is stored: %s', async (_, act, open) => {
    const launched = await launch({ ...fixed, ...SIDE_COLUMN_KEYS }, [], act);
    expect(launched.store.getState().cardsOpen).toEqual(open);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(launched.after()['cards.open']).toEqual({ version: 1, open });
    expect((await launch(launched.after())).store.getState().cardsOpen).toEqual(open);
  });

  it('takes F’s one width as the wide width, 380 as automatic, and keeps 380 once dragged to it', async () => {
    const at = (width: number) => ({ ...fixed, regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, width } } });
    expect((await launch(at(380))).store.getState().panelWidths).toEqual({ version: 1, wide: null, narrow: null });
    const dragged = await launch(at(512));
    expect(dragged.store.getState().panelWidths).toEqual({ version: 1, wide: 512, narrow: null });
    expect(dragged.sets()).toContainEqual({ key: 'panelTools.widths', value: { version: 1, wide: 512, narrow: null } });
    dragged.store.getState().setPanelWidth(380); // nothing in view: the narrow width
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const later = await launch(dragged.after());
    expect(later.store.getState().panelWidths).toEqual({ version: 1, wide: 512, narrow: 380 });
    later.store.getState().setPanelWidth(null);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(later.after()).toMatchObject({ 'panelTools.widths': { version: 1, wide: 512, narrow: null }, regions: { panel: { width: 380 } } });
  });

  it('reads cards.open absent, or holding a card it does not know, as Environment open', async () => {
    expect((await launch({ ...fixed, ...SIDE_COLUMN_KEYS, 'cards.open': undefined })).store.getState().cardsOpen).toEqual(['environment']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await launch({ ...fixed, ...SIDE_COLUMN_KEYS, 'cards.open': { version: 1, open: ['context', 'artifacts'] } })).store.getState().cardsOpen).toEqual(['environment']);
    warn.mockRestore();
    expect((await launch({ ...fixed, ...SIDE_COLUMN_KEYS, 'cards.open': { version: 1, open: ['context'] } })).store.getState().cardsOpen).toEqual(['context']);
  });
});

// UX wave U7b (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, Interfaces §F "At hydration"
// and §G): the page under its own key, written while a page is open and deleted when none is.
describe('the page’s key', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const PAGE = { kind: 'customize', view: 'mine', show: 'skills' } as const;
  const stored = (destination: unknown) => ({ version: 1, destination });
  // A version-1 `main.tabs`: not the stored form's shape (`canonical` false), as a build before U13a left it.
  const v1 = { version: 1, panes: [{ tabs: [], activeTabId: '' }], focusedPane: 0, splitRatio: 0.5, closedTabs: [] };

  // A launch over layout.json holding the fixed keys, the side column's and `given`; `failing` keys fail their read;
  // `during` acts while the reads are pending. `pages()` is what was written to `destination`.
  async function launch(given: Record<string, unknown>, opts: { failing?: string[]; during?: (store: Store) => void } = {}) {
    const file = older(given);
    const fake = fakeClient({
      'layout.list': { keys: Object.keys(file) },
      'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }),
      'layout.commit': undefined,
    });
    const client = failingReads(fake.client, opts.failing ?? []);
    const store = createLayoutStore();
    running.push(persistLayout(client, store));
    const hydrating = store.getState().hydrate(client, () => true);
    opts.during?.(store);
    await vi.runAllTimersAsync();
    await hydrating;
    const writes = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).flatMap(({ entries }) => entries);
    const pages = () => writes().filter((write) => write.key === 'destination').map((write) => write.value);
    return { store, pages, writes, after: () => applied(file, writes()) };
  }

  it('a page opened is written as its stored form after the delay; closed, the key is deleted', async () => {
    const { store, pages } = await launch({});
    store.getState().openDestination(PAGE);
    expect(pages()).toEqual([]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(pages()).toEqual([stored(PAGE)]);
    store.getState().closeDestination();
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(pages()).toEqual([stored(PAGE), null]);
    expect(storedLayout(store.getState()).get('destination'), 'what the suites hold against build F: null while no page is open').toBeNull();
  });

  // The build before knows the Projects page and no project's list: it reads `destination` strictly, so that key stays as
  // it writes it, and the list has a key of its own.
  it('a project’s list is written beside its page, whose stored form stays what the build before it reads', async () => {
    const { store, pages, writes } = await launch({});
    const opened = () => writes().filter((write) => write.key === 'projects.open').map((write) => write.value);
    store.getState().openDestination({ kind: 'projects', project: 'repo:orchard' });
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(pages()).toEqual([stored({ kind: 'projects' })]);
    expect(opened()).toEqual([{ version: 1, project: 'repo:orchard' }]);
    store.getState().openDestination({ kind: 'projects' });
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(opened()).toEqual([{ version: 1, project: 'repo:orchard' }, null]);
    expect(pages().at(-1)).toEqual(stored({ kind: 'projects' }));
  });

  it('a relaunch opens the list again, and lets one go whose page is closed', async () => {
    const open = { version: 1, project: 'repo:orchard' };
    const again = await launch({ destination: stored({ kind: 'projects' }), 'projects.open': open });
    expect(again.store.getState().destination).toEqual({ kind: 'projects', project: 'repo:orchard' });
    expect(again.writes().filter((write) => write.key === 'projects.open')).toEqual([]);
    const closed = await launch({ 'projects.open': open });
    expect(closed.store.getState().destination).toBeNull();
    expect(closed.writes().filter((write) => write.key === 'projects.open')).toEqual([{ key: 'projects.open', value: null }]);
  });

  it('the Settings dialog is never written', async () => {
    const { store, pages } = await launch({});
    store.getState().openSettings('voice');
    vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS * 2);
    window.dispatchEvent(new Event('beforeunload'));
    expect(pages()).toEqual([]);
  });

  it('rule 4: a stored page over the stored form’s shape opens, and nothing is written', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE) });
    expect(store.getState().destination).toEqual(PAGE);
    vi.advanceTimersByTime(1000);
    expect(pages()).toEqual([]);
  });

  it('rule 5: a stored page over another shape of main.tabs does not open, and the key is deleted', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE), 'main.tabs': v1 });
    expect(store.getState().destination).toBeNull();
    expect(pages()).toEqual([null]);
  });

  // Rule 4 asks the shape of the stored `main.tabs`, not of the default read in its place.
  it('rule 5: a stored page over a main.tabs that does not parse does not open, and the key is deleted', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, pages } = await launch({ destination: stored(PAGE), 'main.tabs': { version: 9 } });
    expect(warn.mock.calls.filter(([line]) => String(line).includes('main.tabs'))).toHaveLength(1);
    expect(store.getState().destination).toBeNull();
    expect(pages()).toEqual([null]);
    warn.mockRestore();
  });

  it('rule 5: a stored page with no main.tabs in the file does not open, and the key is deleted', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE), 'main.tabs': null });
    expect(store.getState().destination).toBeNull();
    expect(pages()).toEqual([null]);
  });

  it('a failed read of main.tabs opens no stored page and writes nothing to destination, the key left in the file', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, pages } = await launch({ destination: stored(PAGE) }, { failing: ['main.tabs'] });
    expect(store.getState().destination).toBeNull();
    vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS * 2);
    window.dispatchEvent(new Event('beforeunload'));
    expect(pages()).toEqual([]);
    expect(error.mock.calls.filter(([line]) => String(line).includes('main.tabs'))).toHaveLength(1);
    error.mockRestore();
  });

  it('rule 5: a stored value that does not parse opens nothing, is warned once, and is left in the file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, pages } = await launch({ destination: stored({ kind: 'settings' }) });
    expect(store.getState().destination).toBeNull();
    expect(warn.mock.calls.filter(([line]) => String(line).includes('destination'))).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(pages()).toEqual([]);
    store.getState().openDestination({ kind: 'library' }); // the next page opened replaces it
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(pages()).toEqual([stored({ kind: 'library' })]);
    warn.mockRestore();
  });

  it('rule 1: a page the person opened before the read is what stays open, written over the stored one', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE) }, { during: (s) => s.getState().openDestination({ kind: 'projects' }) });
    expect(store.getState().destination).toEqual({ kind: 'projects' });
    expect(pages()).toEqual([stored({ kind: 'projects' })]);
  });

  it('rule 1: a page the person opened and closed before the read leaves none, the stored key deleted', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE) }, { during: (s) => { s.getState().openDestination({ kind: 'projects' }); s.getState().closeDestination(); } });
    expect(store.getState().destination).toBeNull();
    expect(pages()).toEqual([null]);
  });

  it('rule 2: an act of the person’s that showed a tab before the read leaves none, the stored key deleted', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE) }, { during: (s) => s.getState().openSession(A) });
    expect(store.getState().destination).toBeNull();
    expect(pages()).toEqual([null]);
  });

  it('rule 2 does not count an open made inside quietly: the stored page opens', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE) }, { during: (s) => quietly(() => s.getState().openSession(A)) });
    expect(store.getState().destination).toEqual(PAGE);
    expect(pages()).toEqual([]);
  });

  it('a read of the key that failed writes nothing to it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, pages } = await launch({ destination: stored(PAGE) }, { failing: ['destination'], during: (s) => s.getState().openDestination({ kind: 'projects' }) });
    expect(store.getState().destination).toEqual({ kind: 'projects' });
    expect(pages()).toEqual([]);
    error.mockRestore();
  });

  // M6 (A8; "At hydration", rule 3): `main.tabs` as build F writes it, with tabs of the four retired kinds. The tab in
  // front decides: a Customize, Projects or library tab opens its page, a Settings tab none and no stored page over it.
  describe('rule 3: a retired tab in front', () => {
    const session = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
    const settingsTab = { id: 'settings', kind: 'settings', section: 'engine', pinned: false };
    const customizeTab = { id: 'customize', kind: 'customize', section: 'skills', pinned: false };
    const projectsTab = { id: 'projects', kind: 'projects', pinned: false };
    const artifactsTab = { id: 'artifacts', kind: 'artifacts', pinned: false };
    const fWrote = (active: string, key: string = at('proj-x')) => ({
      version: 3,
      current: key,
      sets: { [key]: { panes: [{ tabs: [session, settingsTab, customizeTab], activeTabId: active }, { tabs: [projectsTab], activeTabId: 'projects' }], focusedPane: 0, splitRatio: 0.5 } },
      closedTabs: [artifactsTab],
    });
    const RETIRED_IDS = ['settings', 'customize', 'projects', 'artifacts'];
    const idsIn = (value: unknown) => JSON.stringify(value).match(/"id":"[^"]*"/g) ?? [];

    it('A8: a Customize tab at Skills in front opens Customize at Skills, and the page and the tabs without the four are written; a second launch over what was written opens the same page and writes nothing', async () => {
      const first = await launch({ 'main.tabs': fWrote('customize') });
      expect(first.store.getState().destination).toEqual(PAGE);
      expect(first.pages()).toEqual([stored(PAGE)]);
      const tabs = first.writes().filter((write) => write.key === 'main.tabs');
      expect(tabs).toHaveLength(1);
      expect(idsIn(tabs[0].value).filter((id) => RETIRED_IDS.some((retired) => id === `"id":"${retired}"`))).toEqual([]);
      expect(stripIn(tabs[0].value).panes.map((pane) => [pane.tabs.map((tab) => tab.id), pane.activeTabId])).toEqual([[[session.id], session.id]]);
      const second = await launch(first.after());
      expect(second.store.getState().destination).toEqual(PAGE);
      vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS * 2);
      expect(second.writes()).toEqual([]);
    });

    it('a Projects tab in front opens Projects', async () => {
      const value = fWrote(session.id);
      const { store } = await launch({ 'main.tabs': { ...value, sets: { [at('proj-x')]: { ...value.sets[at('proj-x')], focusedPane: 1 } } } });
      expect(store.getState().destination).toEqual({ kind: 'projects' });
    });

    it('a Settings tab in front opens no page, and a stored page over tabs of the stored form’s shape is deleted, not restored', async () => {
      const { store, pages } = await launch({ 'main.tabs': fWrote('settings', 'none'), destination: stored({ kind: 'library' }) });
      expect(store.getState().destination).toBeNull();
      expect(store.getState().settings, 'the dialog is never opened by a relaunch').toBeNull();
      expect(pages()).toEqual([null]);
    });
  });

  it('a profile that holds no destination costs no read of it', async () => {
    const fake = fakeClient({ 'layout.list': { keys: ['regions', 'main.tabs', 'panel.pinned', ...Object.keys(SIDE_COLUMN_KEYS)] }, 'layout.get': () => ({ value: null }), 'layout.commit': undefined });
    await createLayoutStore().getState().hydrate(fake.client, () => true);
    expect((fake.invoked('layout.get') as { key: string }[]).map((read) => read.key)).not.toContain('destination');
  });
});

// Session tabs (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Bindings 1 and 7), in place of the ordered writes
// of UX wave U6b-1: a move is one change of one state and one write of the file, so at every point a reload could read, a
// moved tab is in one place, with its params, and never in none or in two. An interrupted write leaves the last whole state.
describe('a move and the file', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });

  const FILE = '/r/app.ts';
  const KEY = `file:${TEST_MACHINE}:${FILE}`;
  const files = { id: 'files:aaaa0001', toolId: 'files', pinned: false };
  const chat: TabRef = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
  const fileTab: TabRef = { id: KEY, kind: 'file', path: FILE, line: 7, appSessionId: A, machine: TEST_MACHINE, pinned: false };
  // A's space: its chat and a file in the main area, a Files tab with params on the right.
  const profile = older({
    'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [chat, fileTab], activeTabId: KEY }] }),
    [`panel.${A}`]: { tabs: [files], activeTabId: files.id },
    'panelTools.params': { version: 1, params: { [files.id]: { root: '/r' } } },
  });

  // A main process that keeps a commit when it is answered ok; one held answers when the test says, a failing one keeps nothing.
  async function run(given: Record<string, unknown> = profile) {
    const start = over(given);
    await start.hydrate();
    start.stop();
    const file = start.after();
    const fake = fakeClient({ 'layout.list': { keys: Object.keys(file) }, 'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }) });
    const stored: Record<string, unknown>[] = [file]; // what a reload would read, after each write that landed
    const sent: Write[][] = [];
    const waiting: ((ok: boolean) => void)[] = [];
    let mode: 'land' | 'hold' | 'fail' = 'land';
    const client = {
      ...fake.client,
      invoke(name: string, input: { entries: Write[] }, opts?: unknown) {
        if (name !== 'layout.commit') return (fake.client.invoke as (n: string, i: unknown, o?: unknown) => Promise<unknown>)(name, input, opts);
        sent.push(input.entries);
        return new Promise((resolve) => {
          const answer = (ok: boolean) => {
            if (ok) stored.push(applied(stored.at(-1)!, input.entries));
            resolve(ok ? { ok: true, value: undefined } : { ok: false, error: { code: 'internal', message: 'disk full' } });
          };
          if (mode === 'hold') waiting.push(answer);
          else answer(mode === 'land');
        });
      },
    } as unknown as MawsBridge;
    const store = createLayoutStore();
    running.push(persistLayout(client, store));
    const hydrating = store.getState().hydrate(client, () => true);
    await vi.runAllTimersAsync();
    await hydrating;
    return {
      store, sent, stored,
      now: (next: typeof mode) => void (mode = next),
      answer: async (ok: boolean) => {
        waiting.shift()?.(ok);
        await vi.advanceTimersByTimeAsync(0);
      },
      settle: () => vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS * 4),
    };
  }

  // Where a launch over `file` finds each of the two tabs, and what the Files tab holds.
  async function found(file: Record<string, unknown>) {
    const read = over(file);
    await read.hydrate();
    const state = read.store.getState();
    const places = (id: string) => [...tabsIn(state, A).map((tab) => ['main', tab]), ...state.effectivePanelTabs(A).map((ref) => ['side', ref.id])].filter(([, tab]) => tab === id).map(([place]) => place);
    return { file: places(KEY), files: places(files.id), params: state.panelParams[files.id], line: (state.panelBySession.get(A)?.tabs.find((ref) => ref.id === KEY)?.tab ?? allTabs(state.main).find((tab) => tab.id === KEY)) as unknown };
  }
  const whole = async (stored: Record<string, unknown>[]) => {
    for (const file of stored) {
      const at = await found(file);
      expect([at.file.length, at.files.length, at.params, at.line]).toEqual([1, 1, { root: '/r' }, fileTab]);
    }
  };
  const toSide = (store: Store) => store.getState().moveTo(KEY, { place: 'side' });
  const toMain = (store: Store) => store.getState().moveTo(files.id, { place: 'main' });

  it.each([
    ['a file to the right', toSide, { file: ['side'], files: ['side'] }],
    ['a tool to the main area', toMain, { file: ['main'], files: ['main'] }],
  ] as const)('%s is one write, which holds both places of it', async (_, move, places) => {
    const { store, sent, stored, settle } = await run();
    expect(move(store)).toBe(true);
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].map(({ key }) => key)).toContain(`space.${A}`);
    expect(await found(stored.at(-1)!)).toMatchObject(places);
    await whole(stored);
  });

  // The build before spaces is given both under its own keys, so it shows each wherever it stands.
  it('leaves the build before spaces the file in its strip and the tool in its list, in either place', async () => {
    const { store, stored, settle } = await run();
    toSide(store);
    toMain(store);
    await settle();
    for (const file of stored) {
      expect(stripIn(file['main.tabs']).panes.flatMap((pane) => pane.tabs)).toContainEqual(fileTab);
      expect((file[`panel.${A}`] as { tabs: unknown[] }).tabs).toEqual([files]);
      expect(file['panelTools.params']).toEqual({ version: 1, params: { [files.id]: { root: '/r' } } });
    }
  });

  const orders: [string, (store: Store) => void, (store: Store) => void][] = [
    ['the file to the right, then the tool to the main area', toSide, toMain],
    ['the tool to the main area, then the file to the right', toMain, toSide],
  ];

  it.each(orders)('%s, the first write held: every stored state holds each tab once, and both moves land', async (_, one, two) => {
    const { store, sent, stored, now, answer, settle } = await run();
    now('hold');
    one(store);
    await settle();
    two(store);
    await settle();
    expect(sent, 'one write at a time').toHaveLength(1);
    now('land');
    await answer(true);
    await settle();
    await whole(stored);
    expect(await found(stored.at(-1)!)).toMatchObject({ file: ['side'], files: ['main'] });
  });

  it.each(orders)('%s, the writes failing: the file keeps its last whole state, and the next change stores all of it', async (_, one, two) => {
    const { store, stored, now, settle } = await run();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    now('fail');
    one(store);
    await settle();
    two(store);
    await settle();
    expect(error).toHaveBeenCalledWith('[layout] layout.commit failed', { code: 'internal', message: 'disk full' });
    error.mockRestore();
    expect(stored).toHaveLength(1);
    expect(await found(stored[0])).toMatchObject({ file: ['main'], files: ['side'] }); // where they were
    now('land');
    store.getState().setSidebar({ width: 255 }); // a later change of something else, no unload
    await settle();
    expect(stored.at(-1)).toEqual(storedOf(store.getState()));
    expect(await found(stored.at(-1)!)).toMatchObject({ file: ['side'], files: ['main'] });
    await whole(stored);
  });

  it.each(orders)('%s, a write still on its way at the unload: whatever part of what was sent lands, each tab is stored once', async (_, one, two) => {
    const { store, sent, stored, now, settle } = await run();
    now('hold');
    one(store);
    await settle();
    two(store);
    window.dispatchEvent(new Event('beforeunload'));
    expect(sent).toHaveLength(2);
    // none, the first alone, both in order, or the second alone (the first failed)
    const first = applied(stored[0], sent[0]);
    await whole([stored[0], first, applied(first, sent[1]), applied(stored[0], sent[1])]);
    expect(applied(first, sent[1])).toEqual(storedOf(store.getState()));
  });

  it('a session opened while a move’s write is on its way or failing goes out with the move, and at once when it can', async () => {
    const { store, sent, stored, now, answer, settle } = await run();
    now('hold');
    toSide(store);
    await settle();
    store.getState().openSession(C);
    expect(sent).toHaveLength(1);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    now('land');
    await answer(false); // the move's write failed; no write delay passes
    error.mockRestore();
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(stored.at(-1)!['main.tabs'])).toContain(`session:${C}`);
    expect(await found(stored.at(-1)!)).toMatchObject({ file: ['side'], files: ['side'] });
    await whole(stored);
  });

  it('a tab removed for good is in no stored state after it, and its params with it', async () => {
    const { store, stored, settle } = await run();
    store.getState().removeTools(new Set([files.id]));
    await settle();
    expect(await found(stored.at(-1)!)).toMatchObject({ file: ['main'], files: [], params: undefined });
    expect(stored.at(-1)!['panelTools.params']).toEqual({ version: 1, params: {} });
  });
});
