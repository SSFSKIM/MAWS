import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AppSessionId, ProjectId } from '@shared/graph/ids';
import { EMPTY_TAB_SET, LAYOUT_DEFAULTS, NO_PROJECT, storedMain, stripOf, type LayoutMain, type LayoutRegions, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { fakeClient } from '../../../../test/support/fake-client';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import type { MawsBridge } from '@shared/ipc/schema';
import { createLayoutStore, quietly, storedLayout, type LayoutState } from './layout';
import { sideGroups } from '../panel/surface-model'; // UX wave U8b
import { buildFSchemaOf } from '../../../../test/support/layout-build-f'; // UX wave U8b
import { allTabs } from './layout-model';
import { LAYOUT_WRITE_DELAY_MS, persistLayout, writeAgain } from './layout-persist';
import { READ_AGAIN_MS, type ReadOptions } from './layout-read';
import { HOME, stripOfSpace, type SpaceKey } from './spaces';

const A = at('app-a' as AppSessionId);
const B = at('app-b' as AppSessionId);
const C = at('app-c' as AppSessionId);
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
  const hydrate = async (known: (id: AppSessionId) => boolean = () => true, opts: ReadOptions = {}) => {
    const hydrating = store.getState().hydrate(fake.client, known, opts);
    await vi.runAllTimersAsync();
    await hydrating;
  };
  const writes = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).map(({ entries }) => entries);
  const sets = () => writes().flat();
  return { store, stop, hydrate, sets, commits: () => writes().map((entries) => entries.map(({ key }) => key)), after: () => applied(file, sets()) };
}
const setup = (given: Record<string, unknown> = {}) => over(older(given));

// A file of the build before spaces as this build's first launch over it leaves it.
async function ours(given: Record<string, unknown> = {}, known?: (id: AppSessionId) => boolean, opts?: ReadOptions) {
  const first = setup(given);
  await first.hydrate(known, opts);
  first.stop();
  return first.after();
}
// Nothing about the spaces is told by which of their keys a change happened to write; a test of one key asks for it.
const valuesOf = (sets: readonly Write[], key: string) => sets.filter((entry) => entry.key === key).map(({ value }) => value);

// A bridge whose first `times` reads of each key given answer with a failure (`layout.list` among them: its listing).
function failingReads(client: MawsBridge, failing: readonly string[], times = 1): MawsBridge {
  const invoke = client.invoke as unknown as (name: string, input: { key?: string }, ...rest: unknown[]) => Promise<unknown>;
  const left = new Map(failing.map((key) => [key, times]));
  const fails = (what: string) => {
    const n = left.get(what) ?? 0;
    left.set(what, n - 1);
    return n > 0;
  };
  return { ...client, invoke: (name: string, input: { key?: string }, ...rest: unknown[]) => (fails(name === 'layout.get' ? input.key! : name) ? Promise.resolve({ ok: false, error: { code: 'internal', message: 'x' } }) : invoke(name, input, ...rest)) } as unknown as MawsBridge;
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
  });

  // Binding 7: a state made of less than the file holds is never written, for it would take the place of what was not read.
  it.each(['main.tabs', 'layout.list'])('while the read of %s fails nothing is written; once it is answered, what the person did meanwhile is applied to all that was stored', async (failing) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const page: TabRef = { id: `file:${TEST_MACHINE}:/w/b.md`, kind: 'file', path: '/w/b.md', line: null, appSessionId: B, machine: TEST_MACHINE, pinned: false };
    const chats = [A, B].map((id): TabRef => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false }));
    const list = { tabs: [{ id: 'files:1', toolId: 'files', pinned: false }], activeTabId: 'files:1' };
    const regions = { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, width: 410 } };
    const file = older({ regions, 'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [...chats, page], activeTabId: chats[0].id }] }), [`panel.${A}`]: list });
    const fake = fakeClient({ 'layout.list': { keys: Object.keys(file) }, 'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }), 'layout.commit': undefined });
    const client = failingReads(fake.client, [failing], 3);
    const store = createLayoutStore();
    running.push(persistLayout(client, store));
    const hydrating = store.getState().hydrate(client, () => true);
    const writes = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).map(({ entries }) => entries);
    await vi.advanceTimersByTimeAsync(READ_AGAIN_MS);
    store.getState().openSession(C);
    await vi.advanceTimersByTimeAsync(READ_AGAIN_MS);
    window.dispatchEvent(new Event('beforeunload'));
    expect([store.getState().hydrated, writes()]).toEqual([false, []]);
    await vi.advanceTimersByTimeAsync(READ_AGAIN_MS);
    await hydrating;
    expect(error).toHaveBeenCalledTimes(1); // said once, however long it takes
    error.mockRestore();
    const state = store.getState();
    expect([state.shown, state.recent, tabsIn(state, B), state.panelBySession.get(A)?.tabs, state.regions.sidebar.width]).toEqual([C, [C, A, B], [`session:${B}`, page.id], list.tabs, 410]);
    expect(writes()).toHaveLength(1);
    expect(applied(file, writes().flat())).toEqual(storedOf(state));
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

  // What main does whenever a key is written (it opens every held address as `main.tabs` is) is asked for by writing the key
  // again: never apart from the rest of its moment, or the file would hold one moment's tabs beside another's spaces.
  it('writes a key again at once when asked, with every change that waits', async () => {
    const { store, hydrate, commits, after } = over(await ours());
    await hydrate();
    for (const id of [C, B]) store.getState().openSession(id);
    store.getState().openSession(C, { here: true });
    store.getState().openSession(A);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const before = commits().length;
    writeAgain('main.tabs', store);
    expect(commits().slice(before)).toEqual([['main.tabs']]);
    await vi.advanceTimersByTimeAsync(0);
    store.getState().openSession(B); // no session joins the open ones, so it waits
    expect(commits()).toHaveLength(before + 1);
    writeAgain('main.tabs', store);
    expect(commits()).toHaveLength(before + 2);
    expect(commits().at(-1)).toEqual(expect.arrayContaining(['main.tabs', 'spaces', 'spaces.projected']));
    expect(after()).toEqual(storedOf(store.getState()));
    const next = over(after());
    await next.hydrate();
    expect(next.store.getState().shown).toBe(B);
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

  // P4-B3 (M3): the pin selection while no session is in view was transient (no key held it), so a pinned tab selected
  // with no session came back as the Session overview at a relaunch (tracker row 290). It has a key of its own now.
  it('writes the no-session selection to its own key and reads it back among the pins', async () => {
    const pins = [{ id: 'p1', toolId: 'terminal', pinned: true }, { id: 'p2', toolId: 'files', pinned: true }];
    const { store, hydrate, sets, after } = over(await ours({ 'panel.pinned': pins }));
    await hydrate();
    store.getState().showSurfaceTab(null, 'p2'); // UX wave U8b: the act that shows a pin with no session
    vi.advanceTimersByTime(1000);
    expect(valuesOf(sets(), 'panelTools.activeNoSession')).toEqual([{ version: 1, activeTabId: 'p2' }]);
    expect(valuesOf(sets(), 'panelTools.surfaces')).toEqual([{ version: 2, stacks: { '@none': ['p2'] }, pinnedTools: [], contexts: {} }]);
    const again = over(after());
    await again.hydrate();
    expect(again.store.getState().panelActiveNoSession).toBe('p2');
    vi.advanceTimersByTime(1000);
    expect(again.sets()).toEqual([]);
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
});

describe('a main.tabs the reader cannot read', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const session = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
  const unreadable = { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { ...EMPTY_TAB_SET, panes: [{ tabs: [{ ...session, pinned: 'yes' }], activeTabId: session.id }] } }, closedTabs: [] };

  it('never writes the default over a value it could not read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, hydrate, sets } = setup({ 'main.tabs': unreadable });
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

  // RW11 H3: told of the org's machines once (../ipc/departures.ts)
  it.each([false, true])('removes the machine’s own page and Customize from parked main and side tabs, including on relaunch (closed: %s)', async (closed) => {
    const first = over(await ours());
    await first.hydrate();
    for (const [session, place, view] of [[A, 'main', undefined], [B, 'side', 'customize']] as const) {
      first.store.getState().openSession(session);
      const id = `page-machine:${place}`;
      first.store.getState().placeTab(session, { id, kind: 'tool', toolId: 'page-machine', pinned: false }, { place }, true);
      first.store.getState().setPanelParams(id, { at: { kind: 'machine', ref: OTHER_MACHINE, view } });
      if (closed) first.store.getState().removeTools(new Set([id]), session);
    }
    first.store.getState().openSession(C);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const { store, hydrate, after } = over(first.after());
    await hydrate();
    const pages = (state: LayoutState) => [
      ...tabsIn(state, A), ...state.effectivePanelTabs(B).map((tab) => tab.id),
      ...[A, B].flatMap((key) => stripOfSpace(state, key)?.closedTabs.map(({ tab }) => tab.id) ?? []),
    ].filter((id) => id.startsWith('page-machine:'));
    const tell = (is: 'enrolled' | 'removed', version: number) => store.getState().tellDepartures(new Map([[OTHER_MACHINE as string, { is, name: 'studio' }]]), { version, hash: 'h', certified: {} }, () => false);
    tell('enrolled', 4);
    expect(pages(store.getState())).toEqual(['page-machine:main', 'page-machine:side']);
    tell('removed', 5);
    expect(pages(store.getState())).toEqual([]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const next = over(after());
    await next.hydrate();
    expect(pages(next.store.getState())).toEqual([]);
  });

  it('a machine the org removed: its tabs go in the write that says so, which the next start reads; one enrolled again keeps its own', async () => {
    const onB = addressOf(OTHER_MACHINE, 'app-b' as AppSessionId);
    const { store, hydrate, commits, after } = over(await ours());
    await hydrate();
    expect(store.getState().departed).toBeNull();
    store.getState().openSession(A);
    store.getState().openSession(onB);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const [first, second] = [4, 5].map((version) => ({ version, hash: 'h', certified: {} }));
    const says = (is: 'removed' | 'enrolled', mark: typeof first) => store.getState().tellDepartures(new Map([[OTHER_MACHINE as string, { is, name: 'studio' }]]), mark!, () => false);
    expect([says('enrolled', first), store.getState().shown]).toEqual([[], onB]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    const before = commits().length;
    expect([says('removed', second), store.getState().shown]).toEqual([[OTHER_MACHINE], A]);
    await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
    expect(commits().slice(before)).toEqual([expect.arrayContaining(['main.tabs', 'machines.departed'])]);
    const next = over(after());
    await next.hydrate();
    expect([next.store.getState().departed, tabsIn(next.store.getState(), onB)]).toEqual([second, []]);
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

  // A launch over `file`; `during` acts on the store while the reads are pending; `after()` is layout.json as its writes
  // left it.
  async function launch(file: Record<string, unknown>, during?: (store: Store) => void) {
    const fake = fakeClient({
      'layout.list': { keys: Object.keys(file) },
      'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }),
      'layout.commit': undefined,
    });
    const store = createLayoutStore();
    running.push(persistLayout(fake.client, store));
    const hydrating = store.getState().hydrate(fake.client, () => true, { multiInstance });
    during?.(store);
    await vi.runAllTimersAsync();
    await hydrating;
    const sets = () => (fake.invoked('layout.commit') as { entries: Write[] }[]).flatMap(({ entries }) => entries);
    const after = () => applied(file, sets());
    return { store, sets, after };
  }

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

  // The branch review's finding 2 (root UC-14: a first read loses nothing): F's two stacked surfaces, and an act that
  // hides A's column while the reads are pending. The prune judges what was stored; the act is replayed after it.
  const shown: TabRef = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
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
    const first = await launch(stacked, acts);
    expect(first.store.getState().panelBySession.get(A)?.tabs).toEqual([files, review]);
    expect(sideGroups(first.store.getState(), A).hidden).toBe(true); // the act holds
    window.dispatchEvent(new Event('beforeunload'));
    const lists = first.sets().filter((write) => write.key === `panel.${A}` && write.value !== null);
    for (const write of lists) expect((write.value as { tabs: unknown[] }).tabs).toContainEqual(files);
    for (const write of first.sets()) expect(write.value === null || (buildFSchemaOf(write.key)?.safeParse(write.value).success ?? true), write.key).toBe(true);
    const next = await launch(first.after());
    expect(next.store.getState().panelBySession.get(A)?.tabs).toEqual([files, review]);
  });

  // The branch review's finding 3: a card's fold changed while the reads are pending is replayed over the stored folds and
  // written, as an early act on the side column is.
  it('a card opened while the reads are pending is open after hydration and stored', async () => {
    const open = ['environment', 'context'];
    const launched = await launch({ ...fixed, ...SIDE_COLUMN_KEYS }, (store) => store.getState().setCardOpen('context', true));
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
});

// The build before spaces keeps what a session's column last showed after its last side tab is closed, with no list left
describe('a column with no tabs left, at the first start', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    running.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });
  const left = {
    [`panel.${A}`]: { tabs: [{ id: 'files:1', toolId: 'files', pinned: false }], activeTabId: 'files:1' },
    'panelTools.surfaces': { version: 2, stacks: { [A]: ['files:1'], [B]: [], [C]: ['files:closed'] }, pinnedTools: [], contexts: {} },
  };

  it('waits for a session not known yet, and goes with one that is found gone', async () => {
    const known = (id: AppSessionId) => id === A;
    const file = older({ ...left, 'main.tabs': storedMain({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [
      { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false }, { id: 'file:1', kind: 'file', path: '/w/notes.md', line: null, appSessionId: C, machine: TEST_MACHINE, pinned: false },
    ], activeTabId: `session:${A}` }] }) });
    const first = over(file);
    await first.hydrate(known, { mayExist: () => true });
    expect(first.after()['panelTools.surfaces']).toMatchObject({ stacks: left['panelTools.surfaces'].stacks });
    await first.store.getState().settleMachine(TEST_MACHINE, async (ids) => new Set(ids.filter((id) => id === C)));
    await vi.runAllTimersAsync();
    expect(first.store.getState().panelSurfaces.stacks).toEqual({ [A]: ['files:1'], [B]: [] });
    expect(allTabs(stripOfSpace(first.store.getState(), HOME)!).map(({ id }) => id)).toEqual(['file:1']); // no tab of the older strip is dropped
    first.stop();
    const again = over(first.after());
    await again.hydrate();
    expect(again.sets()).toEqual([]);
    expect(sideGroups(again.store.getState(), B).hidden).toBe(true);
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

  // A launch over layout.json holding the fixed keys, the side column's and `given`; `during` acts while the reads are
  // pending. `pages()` is what was written to `destination`.
  async function launch(given: Record<string, unknown>, opts: { during?: (store: Store) => void } = {}) {
    const file = older(given);
    const fake = fakeClient({
      'layout.list': { keys: Object.keys(file) },
      'layout.get': ({ key }: { key: string }) => ({ value: file[key] ?? null }),
      'layout.commit': undefined,
    });
    const store = createLayoutStore();
    running.push(persistLayout(fake.client, store));
    const hydrating = store.getState().hydrate(fake.client, () => true);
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

  it('rule 1: a page the person opened before the read is what stays open, written over the stored one', async () => {
    const { store, pages } = await launch({ destination: stored(PAGE) }, { during: (s) => s.getState().openDestination({ kind: 'projects' }) });
    expect(store.getState().destination).toEqual({ kind: 'projects' });
    expect(pages()).toEqual([stored({ kind: 'projects' })]);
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

  // M6 (A8; "At hydration", rule 3): `main.tabs` as build F writes it, with tabs of the four retired kinds. The page the
  // tab in front opens, by its kind, is src/shared/ipc/schema/layout.test.ts's.
  describe('rule 3: a retired tab in front', () => {
    const session = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false };
    const settingsTab = { id: 'settings', kind: 'settings', section: 'engine', pinned: false };
    const customizeTab = { id: 'customize', kind: 'customize', section: 'skills', pinned: false };
    const projectsTab = { id: 'projects', kind: 'projects', pinned: false };
    const artifactsTab = { id: 'artifacts', kind: 'artifacts', pinned: false };
    const fWrote = {
      version: 3,
      current: at('proj-x'),
      sets: { [at('proj-x')]: { panes: [{ tabs: [session, settingsTab, customizeTab], activeTabId: 'customize' }, { tabs: [projectsTab], activeTabId: 'projects' }], focusedPane: 0, splitRatio: 0.5 } },
      closedTabs: [artifactsTab],
    };
    const RETIRED_IDS = ['settings', 'customize', 'projects', 'artifacts'];
    const idsIn = (value: unknown) => JSON.stringify(value).match(/"id":"[^"]*"/g) ?? [];

    it('A8: a Customize tab at Skills in front opens Customize at Skills, and the page and the tabs without the four are written; a second launch over what was written opens the same page and writes nothing', async () => {
      const first = await launch({ 'main.tabs': fWrote });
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

  it('two moves, the first write held: every stored state holds each tab once, and both land', async () => {
    const { store, sent, stored, now, answer, settle } = await run();
    now('hold');
    toSide(store);
    await settle();
    toMain(store);
    await settle();
    expect(sent, 'one write at a time').toHaveLength(1);
    now('land');
    await answer(true);
    await settle();
    await whole(stored);
    expect(await found(stored.at(-1)!)).toMatchObject({ file: ['side'], files: ['main'] });
  });

  it('two moves, the writes failing: the file keeps its last whole state, and the next change stores all of it', async () => {
    const { store, stored, now, settle } = await run();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    now('fail');
    toSide(store);
    await settle();
    toMain(store);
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

  it('two moves, a write still on its way at the unload: whatever part of what was sent lands, each tab is stored once', async () => {
    const { store, sent, stored, now, settle } = await run();
    now('hold');
    toSide(store);
    await settle();
    toMain(store);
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
});
