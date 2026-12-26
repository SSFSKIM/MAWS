import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import type { AgentId, AppSessionId } from '../../graph/ids';
import type { MachineRef } from '../../machine/ref';
import { BoardViewSchema, DEFAULT_BOARD_VIEW } from '../../task-board/view'; // the Task Board's B6 M4
import { FRAME_FILES_MAX, FRAME_SOURCES_MAX } from '../../client-frame/protocol'; // the mod client repair's U5
import { SEALED_DOCUMENT_MAX } from '../../sealed-frame/policy'; // the Task Board's B7
import { fitsSealedDocument } from './layout'; // the Task Board's B7
import { type ClosedTab, commands, DestinationSchema, StoredDestinationSchema, EMPTY_STRIP, events, ExportFolderSchema, LAYOUT_DEFAULTS, type LayoutMain, type LayoutMainV1, type MainTabRef, LayoutKeySchema, LayoutMainSchema, PanelActiveNoSessionSchema, PanelParamsSchema, PanelSurfacesSchema, LayoutRegionsSchema, PanelPinnedSchema, PanelSessionStateSchema, storedMain, storedMainSchema, storedPanelSurfacesSchema, storedRegionsSchema, type Strip, stripOf, type TabRef, TabRefSchema, type TabTarget, tabId, UsageBannersSchema, retiredFront, pageAtStart, type Destination, QuitWaitSchema, BtwSizeSchema, FILES_TREE_EXPANDED_MAX, FilesTreeSchema, WindowZoomSchema, ZOOM_MAX, ZOOM_MIN } from './layout'; // the Task Board's B3 M2: the destination's schemas; C7: UsageBannersSchema; C12: QuitWaitSchema; UX wave U13a: the strip

// P5 O6 M2 (OX2): a layout holds addresses; one written before O6 held bare ids, every one the local machine's, and reads
// lifted with it.
const L = 'LocalMachineRef0000000' as MachineRef;
const at = (id: string) => `${L}/${id}`;
const StoredMainSchema = storedMainSchema(L);
const StoredRegionsSchema = storedRegionsSchema(L);
const STORED_EMPTY = storedMain(EMPTY_STRIP); // the empty strip as `main.tabs` holds it
// A session's tab as version 2 held it (bare) and as version 3 holds it.
const session = (n: number) => ({ id: `session:a${n}`, kind: 'session', appSessionId: `a${n}`, pinned: false });
const lifted = (n: number) => ({ id: `session:${at(`a${n}`)}`, kind: 'session', appSessionId: at(`a${n}`), pinned: false });

describe('layout value shapes', () => {
  it('validates its own defaults', () => {
    expect(LayoutRegionsSchema.parse(LAYOUT_DEFAULTS.regions)).toEqual(LAYOUT_DEFAULTS.regions);
    expect(LayoutMainSchema.parse(STORED_EMPTY)).toEqual(STORED_EMPTY);
    expect(LAYOUT_DEFAULTS.main).toBe(EMPTY_STRIP); // U13a: the store's strip, stored as `storedMain` makes it
    expect(PanelPinnedSchema.parse(LAYOUT_DEFAULTS.panelPinned)).toEqual([]);
    expect(LAYOUT_DEFAULTS.regions.sidebar.width).toBe(240);
    expect(LAYOUT_DEFAULTS.regions.panel.width).toBe(380);
    // W5: the Overview floats over the main area rather than being a tab, so a fresh layout opens on one empty pane and
    // the panel in its default place.
    // U13a: one strip, stored as one set under `none` (W12's envelope); nothing open is its one empty pane.
    expect(STORED_EMPTY).toEqual({ version: 3, current: 'none', sets: { none: { panes: [{ tabs: [], activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] });
    expect(LAYOUT_DEFAULTS.regions.overview).toBeNull();
  });

  // W12: `main.tabs` holds a set per project; version 1 is still read (the store files it by project). P5 O6 M2: version 3
  // holds addresses; version 2 reads lifted to version 3, and version 1 as version 1 with its tabs lifted.
  it('reads main.tabs version 3 as it is, version 2 lifted to version 3 and version 1 lifted as version 1; a set keyed by a project or none', () => {
    const set = { panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }], focusedPane: 0, splitRatio: 0.5 };
    const v3 = { version: 3, current: at('proj-x'), sets: { [at('proj-x')]: set, none: STORED_EMPTY.sets.none }, closedTabs: [] };
    expect(StoredMainSchema.parse(v3)).toEqual(v3);
    const bare = { panes: [{ tabs: [session(1)], activeTabId: session(1).id }], focusedPane: 0, splitRatio: 0.5 };
    const v2 = { version: 2, current: 'proj-x', sets: { 'proj-x': bare, none: STORED_EMPTY.sets.none }, closedTabs: [session(2)] };
    expect(StoredMainSchema.parse(v2)).toEqual({ ...v3, closedTabs: [lifted(2)] });
    expect(StoredMainSchema.parse({ version: 1, ...bare, closedTabs: [] })).toEqual({ version: 1, ...set, closedTabs: [] });
    expect(LayoutMainSchema.safeParse({ version: 1, ...set, closedTabs: [] }).success).toBe(false);
    expect(LayoutMainSchema.safeParse(v2).success).toBe(false);
    expect(StoredMainSchema.safeParse({ ...v3, sets: { [at('proj-x')]: { ...set, extra: 1 } } }).success).toBe(false);
    expect(StoredMainSchema.safeParse({ ...v3, current: '' }).success).toBe(false);
  });

  // P5 O6 M2: every kind of tab version 2 held, lifted: its session's id, a file's or an artifact's machine, its tab id,
  // and every place that names a tab id (a pane's active tab, a floating set's tab) or a project (a set's key, `current`)
  it('lifts every tab of version 2, with every id that names one', () => {
    const agent = { id: 'agent:a1:g1', kind: 'agent', appSessionId: 'a1', agentId: 'g1', pinned: false };
    const file = { id: 'file:/w/x.ts', kind: 'file', path: '/w/x.ts', line: 3, appSessionId: 'a1', pinned: true };
    const loose = { id: 'file:/w/y.ts', kind: 'file', path: '/w/y.ts', line: null, appSessionId: null, pinned: false };
    const diff = { id: 'diff:a1:HEAD', kind: 'diff', appSessionId: 'a1', ref: 'HEAD', pinned: false };
    const artifact = { id: 'artifact:0b6c', kind: 'artifact', artifactId: '0b6c', pinned: false };
    const browser = { id: 'browser:a1:b_0123456789ab', kind: 'browser', appSessionId: 'a1', browserTabId: 'b_0123456789ab', pinned: false };
    const diagnostics = { id: 'diagnostics', kind: 'diagnostics', pinned: false };
    const v2 = {
      version: 2,
      current: 'proj-x',
      sets: {
        'proj-x': { panes: [{ tabs: [session(1), agent, file], activeTabId: 'file:/w/x.ts' }, { tabs: [diff, browser], activeTabId: 'session:a1' }], focusedPane: 1, splitRatio: 0.3, floating: { sessionTabId: 'session:a1', foldedPanel: true } },
        none: { panes: [{ tabs: [loose, artifact, diagnostics], activeTabId: 'artifact:0b6c' }], focusedPane: 0, splitRatio: 0.5 },
      },
      closedTabs: [file],
    };
    const v3 = {
      version: 3,
      current: at('proj-x'),
      sets: {
        [at('proj-x')]: {
          panes: [
            { tabs: [lifted(1), { ...agent, id: `agent:${at('a1')}:g1`, appSessionId: at('a1') }, { ...file, id: `file:${L}:/w/x.ts`, appSessionId: at('a1'), machine: L }], activeTabId: `file:${L}:/w/x.ts` },
            { tabs: [{ ...diff, id: `diff:${at('a1')}:HEAD`, appSessionId: at('a1') }, { ...browser, id: `browser:${at('a1')}:b_0123456789ab`, appSessionId: at('a1') }], activeTabId: lifted(1).id },
          ],
          focusedPane: 1,
          splitRatio: 0.3,
          floating: { sessionTabId: lifted(1).id, foldedPanel: true },
        },
        none: { panes: [{ tabs: [{ ...loose, id: `file:${L}:/w/y.ts`, machine: L }, { ...artifact, id: `artifact:${L}:0b6c`, machine: L }, diagnostics], activeTabId: `artifact:${L}:0b6c` }], focusedPane: 0, splitRatio: 0.5 },
      },
      closedTabs: [{ ...file, id: `file:${L}:/w/x.ts`, appSessionId: at('a1'), machine: L }],
    };
    expect(StoredMainSchema.parse(v2)).toEqual(v3);
    expect(StoredMainSchema.parse(v3)).toEqual(v3); // idempotent: version 3 reads as it is
    const tabs: { id: string }[] = [lifted(1), ...v3.sets[at('proj-x')]!.panes.flatMap((pane): { id: string }[] => pane.tabs), ...v3.sets.none!.panes[0]!.tabs];
    for (const tab of tabs) expect(tabId(TabRefSchema.parse(tab)), tab.id).toBe(tab.id);
  });

  // W11: version 3's expanded projects replace version 2's open page and version 1's collapsed lists; an earlier value
  // keeps its sizes, sort and Overview rect. P3-G (§D1.1): version 4 adds the floating state and the card's sizes; every
  // earlier version reads as version 4, not floating and with no card sizes. P5 O6 M2: version 5 holds addresses, and
  // every earlier version reads as version 5, its project ids lifted ('other' kept).
  it('reads a version-1, version-2, version-3 or version-4 regions value as version 5', () => {
    const v1 = {
      version: 1,
      sidebar: { width: 240, collapsed: true, sort: 'recency', collapsedProjects: ['proj-a'], collapsedSections: ['pinned'] },
      panel: { width: 320, collapsed: false, maximized: true },
    };
    const panel = { ...v1.panel, floating: false };
    expect(StoredRegionsSchema.parse(v1)).toEqual({ version: 5, sidebar: { width: 240, collapsed: true, sort: 'recency', expandedProjects: [] }, panel, overview: null, floatingCard: {} });
    const v2 = { version: 2, sidebar: { width: 260, collapsed: false, sort: 'priority', openProject: 'other' }, panel: v1.panel, overview: { x: 40, y: 12, width: 880, height: 640 } };
    expect(StoredRegionsSchema.parse(v2)).toEqual({ version: 5, sidebar: { width: 260, collapsed: false, sort: 'priority', expandedProjects: ['other'] }, panel, overview: v2.overview, floatingCard: {} });
    expect(StoredRegionsSchema.parse({ ...v2, sidebar: { ...v2.sidebar, openProject: 'proj-a' } }).sidebar.expandedProjects).toEqual([at('proj-a')]);
    expect(StoredRegionsSchema.parse({ ...v2, sidebar: { ...v2.sidebar, openProject: null } }).sidebar.expandedProjects).toEqual([]);
    const v3 = { version: 3, sidebar: { width: 280, collapsed: false, sort: 'recency', expandedProjects: ['proj-a', 'other'] }, panel: { width: 500, collapsed: true, maximized: false }, overview: v2.overview };
    expect(StoredRegionsSchema.parse(v3)).toEqual({ ...v3, version: 5, sidebar: { ...v3.sidebar, expandedProjects: [at('proj-a'), 'other'] }, panel: { ...v3.panel, floating: false }, floatingCard: {} });
    expect(StoredRegionsSchema.safeParse({ ...v3, sidebar: { ...v3.sidebar, openProject: null } }).success).toBe(false);
    // An older shape never carries the newer fields
    expect(StoredRegionsSchema.safeParse({ ...v3, panel: { ...v3.panel, floating: true } }).success).toBe(false);
    expect(StoredRegionsSchema.safeParse({ ...v3, floatingCard: {} }).success).toBe(false);
    // version 4: its project ids, and the session inside a main tab's card key, lifted; a panel tab's key kept
    const v4 = { ...v3, version: 4, panel: { ...v3.panel, floating: true }, floatingCard: { summary: { w: 420, h: 380 }, 'browser:t1': { w: 1, h: 2 }, 'main:session:a1': { w: 3, h: 4 }, 'main:file:/w/x.ts': { w: 5, h: 6 } } };
    expect(StoredRegionsSchema.parse(v4)).toEqual({
      ...v4,
      version: 5,
      sidebar: { ...v3.sidebar, expandedProjects: [at('proj-a'), 'other'] },
      floatingCard: { summary: { w: 420, h: 380 }, 'browser:t1': { w: 1, h: 2 }, [`main:session:${at('a1')}`]: { w: 3, h: 4 }, [`main:file:${L}:/w/x.ts`]: { w: 5, h: 6 } },
    });
  });

  it('reads version 5 as it is: the floating state and the card sizes per panel tab', () => {
    const v5 = { ...LAYOUT_DEFAULTS.regions, panel: { width: 420, collapsed: false, maximized: false, floating: true }, floatingCard: { summary: { w: 420, h: 380 }, 'browser:t1': { w: 500, h: 600 } } };
    expect(StoredRegionsSchema.parse(v5)).toEqual(v5);
    expect(LayoutRegionsSchema.safeParse({ ...v5, panel: { ...v5.panel, floating: undefined } }).success).toBe(false);
    expect(LayoutRegionsSchema.safeParse({ ...v5, floatingCard: { summary: { w: 420.5, h: 380 } } }).success).toBe(false);
    expect(LayoutRegionsSchema.safeParse({ ...v5, floatingCard: { summary: { w: 420, h: 380, x: 0 } } }).success).toBe(false);
    expect(LAYOUT_DEFAULTS.regions).toMatchObject({ version: 5, panel: { floating: false }, floatingCard: {} });
  });

  it('accepts the key grammar and nothing else', () => {
    for (const key of ['regions', 'main.tabs', 'panel.pinned', 'panel.app-1', `panel.${at('app-1')}` /* P5 O6 M2 */, 'window.main', 'usage.banners' /* C7 */, 'library.exportFolder' /* UX wave U5 */, 'window.zoom' /* UX wave U6b-5b */]) {
      expect(LayoutKeySchema.safeParse(key).success, key).toBe(true);
    }
    for (const key of ['main', 'panel.', 'panel.a.b', 'window.other', 'x', 'usage.other' /* C7 */, 'panelTools.other' /* P4-B3 */, 'library.other' /* UX wave U5 */]) expect(LayoutKeySchema.safeParse(key).success, key).toBe(false);
  });

  // UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, decision 23; Interfaces §G): the window's
  // zoom, main's own key, a version and a factor between the two bounds
  it('holds the window’s zoom as a version and a factor from 50 % to 200 %, and nothing else', () => {
    expect([ZOOM_MIN, ZOOM_MAX]).toEqual([0.5, 2]);
    for (const factor of [0.5, 1.25, 2]) expect(WindowZoomSchema.parse({ version: 1, factor })).toEqual({ version: 1, factor });
    for (const value of [{ version: 1, factor: 0.49 }, { version: 1, factor: 2.5 }, { version: 2, factor: 1.25 }, { version: 1 }, { version: 1, factor: 1.25, at: 1 }, 1.25, null]) {
      expect(WindowZoomSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  // UX wave U6b-5b (S3; Interfaces §G): one command, a step, the return to 100 % or the factor as it is, answered with the
  // factor; one event to every app page
  it('carries layout.zoom’s four acts and its answer, and layout.zoomChanged’s factor', () => {
    const zoom = commands['layout.zoom'];
    for (const to of ['in', 'out', 'actual', 'current']) expect(zoom.input.safeParse({ to }).success, to).toBe(true);
    for (const input of [{ to: 'reset' }, {}, { to: 'in', factor: 2 }]) expect(zoom.input.safeParse(input).success, JSON.stringify(input)).toBe(false);
    expect(zoom.output.parse({ factor: 1.25 })).toEqual({ factor: 1.25 });
    expect(events['layout.zoomChanged'].parse({ factor: 0.67 })).toEqual({ factor: 0.67 });
    expect(events['layout.zoomChanged'].safeParse({ factor: 0.67, to: 'out' }).success).toBe(false);
  });

  // UX wave U5 (l6-artifacts-20): main's key for the last export's folder holds a path and nothing else
  it('holds the last export’s folder as a path', () => {
    expect(ExportFolderSchema.parse({ path: '/srv/exports' })).toEqual({ path: '/srv/exports' });
    for (const value of [{ path: '' }, { path: '/a', at: 1 }, '/a', null]) expect(ExportFolderSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
  });

  // P4-B3 (Decision Log 22, X5 as amended): a panel tool's persisted params per panel tab, and the pin selection while no
  // session is in view, each a key of its own at version 1, outside the `panel.` namespace hydration reads as sessions'.
  it('admits the panel tools’ keys: the params per panel tab, opaque to the layout, and the no-session selection', () => {
    for (const key of ['panelTools.params', 'panelTools.activeNoSession']) expect(LayoutKeySchema.safeParse(key).success, key).toBe(true);
    const params = { version: 1, params: { 'artifacts:abcdefgh': { target: 'x' }, 'other:12345678': 'anything' } };
    expect(PanelParamsSchema.parse(params)).toEqual(params);
    expect(PanelParamsSchema.safeParse({ params: {} }).success).toBe(false);
    expect(PanelParamsSchema.safeParse({ ...params, version: 2 }).success).toBe(false);
    expect(PanelParamsSchema.safeParse({ ...params, extra: true }).success).toBe(false);
    for (const activeTabId of ['artifacts:abcdefgh', null]) expect(PanelActiveNoSessionSchema.parse({ version: 1, activeTabId })).toEqual({ version: 1, activeTabId });
    expect(PanelActiveNoSessionSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(PanelActiveNoSessionSchema.safeParse({ version: 1, activeTabId: 3 }).success).toBe(false);
  });

  it('admits the additive surface key and bounded versioned stacks without requiring their refs to be present', () => {
    const value = { version: 2, stacks: { [at('app-a')]: ['files:1', 'terminal:1'], '@none': [] }, pinnedTools: ['files'], contexts: { [at('project-a')]: at('app-a'), none: at('app-b') } };
    expect(LayoutKeySchema.parse('panelTools.surfaces')).toBe('panelTools.surfaces');
    expect(PanelSurfacesSchema.parse(value)).toEqual(value);
    expect(PanelSurfacesSchema.safeParse({ ...value, version: 1 }).success).toBe(false);
    expect(PanelSurfacesSchema.safeParse({ ...value, stacks: { [at('app-a')]: ['a', 'b', 'c'] } }).success).toBe(false);
    expect(PanelSurfacesSchema.safeParse({ ...value, contexts: { none: null } }).success).toBe(false);
    expect(PanelSurfacesSchema.safeParse({ ...value, extra: true }).success).toBe(false);
    // P5 O6 M2: version 1 reads lifted: a session's stack key, a context's project key and every context's session
    const v1 = { version: 1, stacks: { 'app-a': ['files:1', 'terminal:1'], '@none': [] }, pinnedTools: ['files'], contexts: { 'project-a': 'app-a', none: 'app-b' } };
    expect(storedPanelSurfacesSchema(L).parse(v1)).toEqual(value);
    expect(storedPanelSurfacesSchema(L).parse(value)).toEqual(value);
  });

  it('derives deterministic tab ids', () => {
    expect(tabId({ kind: 'session', appSessionId: 'a1' as never })).toBe('session:a1');
    expect(tabId({ kind: 'agent', appSessionId: 'a1' as never, agentId: 'g1' as never })).toBe('agent:a1:g1');
    expect(tabId({ kind: 'file', path: '/x/y.ts', line: 3, appSessionId: null, machine: L })).toBe(`file:${L}:/x/y.ts`); // P5 O6 M2: with its machine
    expect(tabId({ kind: 'diff', appSessionId: 'a1' as never, ref: 'HEAD' })).toBe('diff:a1:HEAD');
    expect(tabId({ kind: 'diagnostics' })).toBe('diagnostics');
    expect(tabId({ kind: 'artifact', artifactId: '0b6c2f2e-6b1a-4d55-9a57-3f1f6f0c2a11', machine: L })).toBe(`artifact:${L}:0b6c2f2e-6b1a-4d55-9a57-3f1f6f0c2a11`); // P3-L; P5 O6 M2
  });

  // P3-L (M6b; Decision Log 10, 18d): the `deliverable` kind is gone from the union; its reader turns a stored deliverable
  // tab into the artifact tab of the same id (the record's id is the artifact's), so the owner's open tabs survive the
  // upgrade. P5 O6 M2: a deliverable tab is older than version 3, so its artifact tab reads lifted, with the local machine.
  describe('a stored main.tabs holding a deliverable tab (before P3-L’s cutover)', () => {
    const ID = '0b6c2f2e-6b1a-4d55-9a57-3f1f6f0c2a11';
    const deliverable = (id = ID, pinned = false) => ({ id: `deliverable:App-1:${id}`, kind: 'deliverable', appSessionId: 'App-1', deliverableId: id, pinned });
    const artifact = (id = ID, pinned = false) => ({ id: `artifact:${id}`, kind: 'artifact', artifactId: id, pinned });
    const liftedArtifact = (id = ID, pinned = false) => ({ id: `artifact:${L}:${id}`, kind: 'artifact', artifactId: id, machine: L, pinned });
    const v2 = (panes: unknown[], closedTabs: unknown[] = []) => ({ version: 2, current: 'proj-x', sets: { 'proj-x': { panes, focusedPane: 0, splitRatio: 0.4 }, none: STORED_EMPTY.sets.none }, closedTabs });
    const v3 = (panes: unknown[], closedTabs: unknown[] = []) => ({ version: 3, current: at('proj-x'), sets: { [at('proj-x')]: { panes, focusedPane: 0, splitRatio: 0.4 }, none: STORED_EMPTY.sets.none }, closedTabs });

    it('is no tab kind of this build', () => {
      expect(TabRefSchema.safeParse(deliverable()).success).toBe(false);
      expect(TabRefSchema.options.map((option) => option.shape.kind.value)).not.toContain('deliverable');
    });

    it('reads as the artifact tab of the same id, pinned as it was, active where it was, in the panes and the history alike', () => {
      const other = '1c7d3f3f-7c2b-4e66-8b68-4f2f7f1d3b22';
      const main = v2([{ tabs: [session(1), deliverable(ID, true)], activeTabId: `deliverable:App-1:${ID}` }, { tabs: [deliverable(other)], activeTabId: `deliverable:App-1:${other}` }], [deliverable(other), session(2)]);
      expect(StoredMainSchema.parse(main)).toEqual(
        v3([{ tabs: [lifted(1), liftedArtifact(ID, true)], activeTabId: `artifact:${L}:${ID}` }, { tabs: [liftedArtifact(other)], activeTabId: `artifact:${L}:${other}` }], [liftedArtifact(other), lifted(2)]),
      );
    });

    it('keeps one tab when the artifact is open as both, the artifact tab kept, the pane’s active tab following it', () => {
      const main = v2([{ tabs: [artifact(), session(1), deliverable()], activeTabId: `deliverable:App-1:${ID}` }]);
      expect(StoredMainSchema.parse(main)).toEqual(v3([{ tabs: [liftedArtifact(), lifted(1)], activeTabId: `artifact:${L}:${ID}` }]));
      const across = v2([{ tabs: [deliverable()], activeTabId: `deliverable:App-1:${ID}` }, { tabs: [artifact(), session(1)], activeTabId: 'session:a1' }]);
      const read = StoredMainSchema.parse(across) as { sets: Record<string, { panes: { tabs: { id: string }[] }[] }> };
      expect(read.sets[at('proj-x')]!.panes.flatMap((pane) => pane.tabs.map((tab) => tab.id))).toEqual([`artifact:${L}:${ID}`, lifted(1).id]);
    });
  });

  // P3-L (whole-branch review): E2's `deliverables` panel tool is the `artifacts` tool from the cutover; a stored panel
  // tab of it reads as an Artifacts tab, its instance id, place, pin and selection kept
  describe('a stored panel tab of the Deliverables tool (before P3-L’s cutover)', () => {
    const ref = (id: string, toolId: string, pinned = false) => ({ id, toolId, pinned });

    it('reads as an Artifacts tab in the pins and in a session’s tabs, its id, place, pin and selection kept', () => {
      expect(PanelPinnedSchema.parse([ref('t1', 'terminal', true), ref('d1', 'deliverables', true)])).toEqual([ref('t1', 'terminal', true), ref('d1', 'artifacts', true)]);
      expect(PanelSessionStateSchema.parse({ tabs: [ref('d1', 'deliverables'), ref('t1', 'terminal')], activeTabId: 'd1' })).toEqual({ tabs: [ref('d1', 'artifacts'), ref('t1', 'terminal')], activeTabId: 'd1' });
    });

    it('keeps one Artifacts tab when a list holds both, the selection following the one kept', () => {
      expect(PanelPinnedSchema.parse([ref('a1', 'artifacts', true), ref('d1', 'deliverables', true)])).toEqual([ref('a1', 'artifacts', true)]);
      expect(PanelSessionStateSchema.parse({ tabs: [ref('t1', 'terminal'), ref('d1', 'deliverables'), ref('a1', 'artifacts')], activeTabId: 'd1' })).toEqual({ tabs: [ref('t1', 'terminal'), ref('a1', 'artifacts')], activeTabId: 'a1' });
    });

    it('still rejects what the panel shapes reject', () => {
      expect(PanelPinnedSchema.safeParse([{ id: 'd1', toolId: 'deliverables' }]).success).toBe(false);
      expect(PanelSessionStateSchema.safeParse({ tabs: [ref('d1', 'deliverables')] }).success).toBe(false);
    });
  });

  // E4a (X14): a browser tab as a main tab, appended after E2's; one per browser tab, keyed by its session and tab id
  it('admits a browser tab with its session and a well-formed browser tab id, and derives its id', () => {
    const tab = { id: `browser:${at('a1')}:b_0123456789ab`, kind: 'browser', appSessionId: at('a1'), browserTabId: 'b_0123456789ab', pinned: false };
    expect(TabRefSchema.parse(tab)).toEqual(tab);
    expect(TabRefSchema.safeParse({ ...tab, browserTabId: 'tab-1' }).success).toBe(false);
    expect(TabRefSchema.safeParse({ ...tab, appSessionId: null }).success).toBe(false);
    expect(TabRefSchema.safeParse({ ...tab, url: 'https://example.com/' }).success).toBe(false);
    expect(TabRefSchema.options.map((option) => option.shape.kind.value)).toContain('browser');
    expect(tabId({ kind: 'browser', appSessionId: 'App-1' as never, browserTabId: 'b_0123456789ab' })).toBe('browser:App-1:b_0123456789ab');
  });

  // P5 O8 M7a (Interfaces §N): a project's channel, one tab per org project (its smnsId), pinnable; appended last, with no
  // layout version, since a build that doesn't know the kind drops the tab
  it('admits a channel tab with its org project, pinnable, and derives its id from it', () => {
    const project = '1f0e2d3c-4b5a-4968-8776-a5b4c3d2e1f0';
    const tab = { id: `channel:${project}`, kind: 'channel', project, pinned: true };
    expect(TabRefSchema.parse(tab)).toEqual(tab);
    expect(TabRefSchema.safeParse({ ...tab, project: undefined }).success).toBe(false);
    expect(TabRefSchema.safeParse({ ...tab, appSessionId: at('a1') }).success).toBe(false);
    expect(TabRefSchema.options.map((option) => option.shape.kind.value).at(-1)).toBe('channel');
    expect(tabId({ kind: 'channel', project })).toBe(tab.id);
    const v3 = { version: 3, current: 'none', sets: { none: { panes: [{ tabs: [tab], activeTabId: tab.id }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [tab] };
    expect(StoredMainSchema.parse(v3)).toEqual(v3);
  });

  // UX wave U7b (O-40): the Settings, Artifacts library, Projects and Customize tabs retired; none is a tab kind.
  it('rejects a tab of the four retired kinds', () => {
    for (const tab of [
      { id: 'settings', kind: 'settings', section: 'browser', pinned: false },
      { id: 'artifacts', kind: 'artifacts', pinned: false },
      { id: 'projects', kind: 'projects', pinned: false },
      { id: 'customize', kind: 'customize', section: 'skills', pinned: false },
    ]) expect(TabRefSchema.safeParse(tab).success, tab.kind).toBe(false);
  });

  // W5: only `StoredMainSchema` still knows the Overview's tab, to drop it from a layout saved before the panel.
  it('rejects an overview tab', () => {
    expect(TabRefSchema.safeParse({ id: 'overview', kind: 'overview', pinned: true }).success).toBe(false);
  });

  it('limits closedTabs to ten and panes to two', () => {
    const tab = { id: 'diagnostics', kind: 'diagnostics', pinned: false } as const;
    const pane = { tabs: [tab], activeTabId: 'diagnostics' };
    expect(LayoutMainSchema.safeParse({ ...STORED_EMPTY, closedTabs: Array(11).fill(tab) }).success).toBe(false);
    const withPanes = (panes: unknown[]) => ({ ...STORED_EMPTY, sets: { none: { ...STORED_EMPTY.sets.none, panes } } });
    expect(LayoutMainSchema.safeParse(withPanes([pane, pane, pane])).success).toBe(false);
    expect(LayoutMainSchema.safeParse(withPanes([pane, pane])).success).toBe(true);
  });

  // W5: every layout saved before the floating Overview holds its tab, first and pinned, in one of its panes (and in the
  // ⌘⇧T history if a hand-edit closed it). Hydration reads `main.tabs` through `StoredMainSchema`, which drops that tab
  // rather than failing the whole value back to the default and losing the user's tabs. (Version 1, so its tabs read
  // lifted: P5 O6 M2.)
  describe('a stored main.tabs from before the floating Overview', () => {
    const overview = { id: 'overview', kind: 'overview', pinned: true };
    const stored = (over: object) => ({ version: 1, panes: [], focusedPane: 0, splitRatio: 0.4, closedTabs: [], ...over });

    it('drops the Overview leading an active pane, activating the pane’s first remaining tab', () => {
      const main = stored({ panes: [{ tabs: [overview, session(1), session(2)], activeTabId: 'overview' }] });
      expect(LayoutMainSchema.safeParse(main).success).toBe(false);
      expect(StoredMainSchema.parse(main)).toEqual(stored({ panes: [{ tabs: [lifted(1), lifted(2)], activeTabId: lifted(1).id }] }));
      // a pane whose active tab was another keeps it
      const other = stored({ panes: [{ tabs: [overview, session(1), session(2)], activeTabId: 'session:a2' }] });
      expect((StoredMainSchema.parse(other) as LayoutMainV1).panes).toEqual([{ tabs: [lifted(1), lifted(2)], activeTabId: lifted(2).id }]);
    });

    it('drops a pane the Overview was the only tab of, focusing pane 0', () => {
      const main = stored({ panes: [{ tabs: [session(1)], activeTabId: 'session:a1' }, { tabs: [overview], activeTabId: 'overview' }], focusedPane: 1 });
      expect(StoredMainSchema.parse(main)).toEqual(stored({ panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }], focusedPane: 0 }));
      // the split's other pane takes the emptied pane 0's place
      const first = stored({ panes: [{ tabs: [overview], activeTabId: 'overview' }, { tabs: [session(2)], activeTabId: 'session:a2' }], focusedPane: 1 });
      expect(StoredMainSchema.parse(first)).toEqual(stored({ panes: [{ tabs: [lifted(2)], activeTabId: lifted(2).id }], focusedPane: 0 }));
    });

    it('leaves one empty pane when the Overview was all there was (the old default)', () => {
      const main = stored({ panes: [{ tabs: [overview], activeTabId: 'overview' }] });
      expect(StoredMainSchema.parse(main)).toEqual(stored({ panes: [{ tabs: [], activeTabId: '' }] }));
    });

    it('drops the Overview from the closed-tab history', () => {
      const main = stored({ panes: [{ tabs: [session(1)], activeTabId: 'session:a1' }], closedTabs: [session(2), overview, session(3)] });
      expect(StoredMainSchema.parse(main).closedTabs).toEqual([lifted(2), lifted(3)]);
    });

    it('reads a layout without the Overview with only its ids lifted, and still rejects what LayoutMainSchema rejects', () => {
      const main = stored({ panes: [{ tabs: [session(1)], activeTabId: 'session:a1' }, { tabs: [session(2)], activeTabId: 'session:a2' }], focusedPane: 1 });
      expect(StoredMainSchema.parse(main)).toEqual(stored({ panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }, { tabs: [lifted(2)], activeTabId: lifted(2).id }], focusedPane: 1 }));
      const pane = { tabs: [session(1)], activeTabId: 'session:a1' };
      expect(StoredMainSchema.safeParse(stored({ panes: [pane, pane, pane] })).success).toBe(false);
      expect(StoredMainSchema.safeParse(stored({ panes: [pane], closedTabs: [{ ...session(2), pinned: 'yes' }] })).success).toBe(false); // P3-G (§D5): a tab of an unknown kind is dropped instead
    });

    // A throw would reject hydration's reads as a whole, so the store would never hydrate (nor persist); a malformed
    // value must fail validation and fall back to the default like any other invalid value.
    it('rejects a malformed value without throwing', () => {
      for (const value of [stored({ panes: [null] }), stored({ panes: [{ tabs: [null], activeTabId: 'x' }] }), stored({ panes: [{ tabs: [null, 'x', 3], activeTabId: 'x' }, 'pane'] }), stored({ panes: 'x' }), null]) {
        expect(StoredMainSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
      }
    });
  });

  // W6 (E1): the Accounts tab retired into the top bar's usage popover; a layout that held it reads without it.
  it('drops the retired Accounts tab from a stored main.tabs, panes and closed-tab history alike', () => {
    const accounts = { id: 'accounts', kind: 'accounts', pinned: false };
    expect(TabRefSchema.safeParse(accounts).success).toBe(false);
    const main = { version: 1, panes: [{ tabs: [session(1), accounts], activeTabId: 'accounts' }], focusedPane: 0, splitRatio: 0.5, closedTabs: [accounts, session(1)] };
    expect(StoredMainSchema.parse(main)).toEqual({ ...main, panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }], closedTabs: [lifted(1)] });
  });

  // UX wave U7b (O-40; its execution document, M6, A8, and Interfaces §F, "At hydration", and §G): a layout build F wrote
  // with tabs of the four retired kinds reads without them, and what was in front decides the page hydration opens.
  describe('the four retired tab kinds (A8)', () => {
    const settingsTab = { id: 'settings', kind: 'settings', section: 'engine', pinned: false };
    const customizeTab = (section: string) => ({ id: 'customize', kind: 'customize', section, pinned: false });
    const projectsTab = { id: 'projects', kind: 'projects', pinned: false };
    const artifactsTab = { id: 'artifacts', kind: 'artifacts', pinned: false };
    const diagnostics = { id: 'diagnostics', kind: 'diagnostics', pinned: false };
    const notes = { id: `file:${L}:/invented/notes.md`, kind: 'file', path: '/invented/notes.md', line: null, appSessionId: null, machine: L, pinned: false };
    // As F writes it: version 3, sets by project, a Settings tab, a Customize tab at Skills in front, a Projects tab in
    // the other pane, a library tab in the closed history, and session and file tabs among them.
    const fWrote = (left: unknown[], active: string, focusedPane: 0 | 1 = 0, key = at('proj-x')) => ({
      version: 3,
      current: key,
      sets: { [key]: { panes: [{ tabs: left, activeTabId: active }, { tabs: [projectsTab, lifted(2)], activeTabId: 'projects' }], focusedPane, splitRatio: 0.5 } },
      closedTabs: [artifactsTab, lifted(3)],
    });
    const A8 = fWrote([lifted(1), settingsTab, customizeTab('skills'), notes], 'customize');
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => void (warn = vi.spyOn(console, 'warn').mockImplementation(() => {})));
    afterEach(() => warn.mockRestore());

    it('reads A8’s value with the four gone, every other tab in its order, a tab active in each pane, and no warning', () => {
      expect(StoredMainSchema.parse(A8)).toEqual({
        ...A8,
        sets: { [at('proj-x')]: { panes: [{ tabs: [lifted(1), notes], activeTabId: lifted(1).id }, { tabs: [lifted(2)], activeTabId: lifted(2).id }], focusedPane: 0, splitRatio: 0.5 } },
        closedTabs: [lifted(3)],
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it('retiredFront answers the page of a Customize, Projects or library tab in front, settings for a Settings tab, and null otherwise', () => {
      expect(retiredFront(A8)).toEqual({ page: { kind: 'customize', view: 'mine', show: 'skills' } });
      expect(retiredFront(fWrote([customizeTab('mcp')], 'customize'))).toEqual({ page: { kind: 'customize', view: 'mine', show: 'connectors' } });
      expect(retiredFront(fWrote([customizeTab('plugins')], 'customize'))).toEqual({ page: { kind: 'customize', view: 'mine', show: 'plugins' } });
      expect(retiredFront(fWrote([lifted(1)], lifted(1).id, 1)), 'the other pane focused').toEqual({ page: { kind: 'projects' } });
      expect(retiredFront(fWrote([artifactsTab, lifted(1)], 'artifacts'))).toEqual({ page: { kind: 'library' } });
      expect(retiredFront(fWrote([settingsTab, lifted(1)], 'settings'))).toBe('settings');
      for (const front of [lifted(1), diagnostics, notes]) expect(retiredFront(fWrote([front, customizeTab('skills')], front.id)), front.kind).toBeNull();
      expect(retiredFront(fWrote([], ''))).toBeNull();
      for (const value of [undefined, null, 'customize', 3, [], {}, { version: 4, current: 'none', sets: {} }, { version: 3, current: 'none', sets: {} }, { version: 3, current: 'none' }, { version: 1 }, { version: 1, panes: 'x' }, { version: 3, current: 'none', sets: { none: { panes: [{ tabs: 'x' }] } } }]) {
        expect(retiredFront(value), JSON.stringify(value)).toBeNull();
      }
    });

    it('retiredFront reads a version-2 value and a version-1 value the same way', () => {
      const v2 = { version: 2, current: 'proj-x', sets: { 'proj-x': { panes: [{ tabs: [session(1), customizeTab('skills')], activeTabId: 'customize' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
      expect(retiredFront(v2)).toEqual({ page: { kind: 'customize', view: 'mine', show: 'skills' } });
      expect(retiredFront({ ...v2, sets: { 'proj-x': { ...v2.sets['proj-x'], panes: [{ tabs: [session(1), settingsTab], activeTabId: 'settings' }] } } })).toBe('settings');
      expect(retiredFront({ ...v2, current: 'proj-y' }), 'current names no set').toBeNull();
      const v1 = { version: 1, panes: [{ tabs: [session(1)], activeTabId: session(1).id }, { tabs: [projectsTab], activeTabId: 'projects' }], focusedPane: 1, splitRatio: 0.5, closedTabs: [] };
      expect(retiredFront(v1)).toEqual({ page: { kind: 'projects' } });
      expect(retiredFront({ ...v1, focusedPane: 0 })).toBeNull();
      expect(StoredMainSchema.parse(v1), 'the pane the drop empties goes, pane 0 focused').toEqual({ ...v1, panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }], focusedPane: 0 });
    });

    // Rules 3 to 5 of "At hydration", one case each.
    it('pageAtStart: a retired page in front wins over a stored page', () => {
      expect(pageAtStart({ rawMain: A8, canonical: false, stored: { kind: 'projects' } })).toEqual({ kind: 'customize', view: 'mine', show: 'skills' });
      expect(pageAtStart({ rawMain: fWrote([artifactsTab], 'artifacts', 0, 'none'), canonical: true, stored: { kind: 'projects' } })).toEqual({ kind: 'library' });
    });

    it('pageAtStart: a Settings tab in front opens none, though a page is stored and the shape is the stored form’s', () => {
      expect(pageAtStart({ rawMain: fWrote([settingsTab], 'settings', 0, 'none'), canonical: true, stored: { kind: 'library' } })).toBeNull();
    });

    it('pageAtStart: a stored page over tabs of the stored form’s shape with Diagnostics in front is restored (F can leave exactly this)', () => {
      const stored: Destination = { kind: 'customize', view: 'discover', show: 'connectors' };
      expect(pageAtStart({ rawMain: fWrote([diagnostics], 'diagnostics', 0, 'none'), canonical: true, stored })).toEqual(stored);
      expect(pageAtStart({ rawMain: fWrote([diagnostics], 'diagnostics', 0, 'none'), canonical: true, stored: null })).toBeNull();
    });

    it('pageAtStart: a stored page over tabs of any other shape is not restored', () => {
      expect(pageAtStart({ rawMain: fWrote([diagnostics], 'diagnostics'), canonical: false, stored: { kind: 'projects' } })).toBeNull();
      expect(pageAtStart({ rawMain: undefined, canonical: false, stored: { kind: 'projects' } }), 'no stored tabs').toBeNull();
    });
  });

  // P3-L (Decision Log 7, 8): one artifact in its kind's editor, one tab per artifact, pinnable like a file tab. P5 O6 M2:
  // with its machine, which its id carries.
  it('admits an artifact tab with its artifact id and machine, pinnable, and derives its id from both', () => {
    const tab = { id: `artifact:${L}:0b6f7d52-1c1f-4c4e-9a37-5d0e7a0d1a01`, kind: 'artifact', artifactId: '0b6f7d52-1c1f-4c4e-9a37-5d0e7a0d1a01', machine: L, pinned: true };
    expect(TabRefSchema.parse(tab)).toEqual(tab);
    expect(TabRefSchema.safeParse({ ...tab, appSessionId: 'a1' }).success, 'no session: the tab is the workspace’s').toBe(false);
    expect(TabRefSchema.safeParse({ ...tab, artifactId: undefined }).success).toBe(false);
    expect(TabRefSchema.safeParse({ ...tab, machine: undefined }).success).toBe(false);
    expect(tabId({ kind: 'artifact', artifactId: tab.artifactId, machine: L })).toBe(tab.id);
    // a stored main.tabs holding one reads as it is, in a pane and in the closed-tab history
    const main = { ...STORED_EMPTY, sets: { none: { panes: [{ tabs: [tab], activeTabId: tab.id }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [{ ...tab, pinned: false }] };
    expect(StoredMainSchema.parse(main)).toEqual(main);
  });

  // P3-G (§D5; the coordinator's condition, 2026-10-12): `main.tabs` keeps its version when a tab kind is added, so its
  // reader drops a tab of a kind it does not know (a later build's, after a downgrade) rather than failing the whole
  // value back to the default; the rest of the layout is kept, and the read warns once.
  describe('a stored main.tabs holding a tab of a kind this build does not know', () => {
    const later = (n: number) => ({ id: `library:${n}`, kind: 'library', shelf: n, pinned: false });
    const v3 = (panes: unknown[], over: object = {}) => ({ version: 3, current: at('proj-x'), sets: { [at('proj-x')]: { panes, focusedPane: 0, splitRatio: 0.4, ...over }, none: STORED_EMPTY.sets.none }, closedTabs: [] });
    const v2 = (panes: unknown[]) => ({ version: 2, current: 'proj-x', sets: { 'proj-x': { panes, focusedPane: 0, splitRatio: 0.4 }, none: STORED_EMPTY.sets.none }, closedTabs: [] });
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    it('drops the tab from a pane, keeping the pane’s active tab', () => {
      const main = v3([{ tabs: [lifted(1), later(1), lifted(2)], activeTabId: lifted(2).id }]);
      expect(StoredMainSchema.parse(main)).toEqual(v3([{ tabs: [lifted(1), lifted(2)], activeTabId: lifted(2).id }]));
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('[layout] dropped 1 tab(s) of unknown kind: library');
    });

    it('activates the pane’s first remaining tab when the dropped tab was the active one', () => {
      const main = v3([{ tabs: [lifted(1), later(1), lifted(2)], activeTabId: 'library:1' }]);
      expect(StoredMainSchema.parse(main)).toEqual(v3([{ tabs: [lifted(1), lifted(2)], activeTabId: lifted(1).id }]));
    });

    it('drops a pane the tab was alone in, focusing pane 0, and leaves one empty pane when nothing else was open', () => {
      const split = v3([{ tabs: [lifted(1)], activeTabId: lifted(1).id }, { tabs: [later(1)], activeTabId: 'library:1' }], { focusedPane: 1 });
      expect(StoredMainSchema.parse(split)).toEqual(v3([{ tabs: [lifted(1)], activeTabId: lifted(1).id }]));
      const alone = v3([{ tabs: [later(1)], activeTabId: 'library:1' }]);
      expect(StoredMainSchema.parse(alone)).toEqual(v3([{ tabs: [], activeTabId: '' }]));
    });

    it('drops the tab from the closed-tab history', () => {
      const main = { ...v3([{ tabs: [lifted(1)], activeTabId: lifted(1).id }]), closedTabs: [lifted(2), later(1), lifted(3)] };
      expect(StoredMainSchema.parse(main).closedTabs).toEqual([lifted(2), lifted(3)]);
    });

    it('drops it from version 2 too, lifting the rest', () => {
      const main = v2([{ tabs: [session(1), later(1), session(2)], activeTabId: 'session:a2' }]);
      expect(StoredMainSchema.parse(main)).toEqual(v3([{ tabs: [lifted(1), lifted(2)], activeTabId: lifted(2).id }]));
    });

    it('warns once per read, naming every unknown kind, across sets, panes and the history', () => {
      const other = (n: number) => ({ id: `canvas:${n}`, kind: 'canvas', pinned: false });
      const main = {
        version: 3,
        current: at('proj-x'),
        sets: {
          [at('proj-x')]: { panes: [{ tabs: [later(1), lifted(1)], activeTabId: lifted(1).id }, { tabs: [other(1), lifted(2)], activeTabId: 'canvas:1' }], focusedPane: 1, splitRatio: 0.4 },
          none: { panes: [{ tabs: [later(3)], activeTabId: 'library:3' }], focusedPane: 0, splitRatio: 0.5 },
        },
        closedTabs: [later(2)],
      };
      expect(StoredMainSchema.parse(main)).toEqual({
        version: 3,
        current: at('proj-x'),
        closedTabs: [],
        sets: {
          [at('proj-x')]: { panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }, { tabs: [lifted(2)], activeTabId: lifted(2).id }], focusedPane: 1, splitRatio: 0.4 },
          none: { panes: [{ tabs: [], activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 },
        },
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('[layout] dropped 4 tab(s) of unknown kind: library, canvas');
    });

    it('reads version 1 the same way', () => {
      const main = { version: 1, panes: [{ tabs: [later(1), session(1)], activeTabId: 'library:1' }], focusedPane: 0, splitRatio: 0.5, closedTabs: [later(2)] };
      expect(StoredMainSchema.parse(main)).toEqual({ ...main, panes: [{ tabs: [lifted(1)], activeTabId: lifted(1).id }], closedTabs: [] });
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('stays silent for a layout with only known kinds, and still fails a known kind that breaks its schema', () => {
      const main = v3([{ tabs: [lifted(1)], activeTabId: lifted(1).id }]);
      expect(StoredMainSchema.parse(main)).toEqual(main);
      expect(StoredMainSchema.safeParse(v3([{ tabs: [{ ...lifted(1), pinned: 'yes' }], activeTabId: lifted(1).id }])).success).toBe(false);
      expect(StoredMainSchema.safeParse({ ...main, closedTabs: [{ id: 'diagnostics', kind: 'diagnostics', pinned: 'no' }] }).success).toBe(false);
      // a tab with no kind at all is malformed, not of an unknown kind
      expect(StoredMainSchema.safeParse(v3([{ tabs: [{ id: 'x', pinned: false }], activeTabId: 'x' }])).success).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  it('owns get, set, commit, list, openExternal and setEnabledActions in main', () => {
    expect(Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.owner]))).toEqual({
      'layout.get': 'main',
      'layout.set': 'main',
      'layout.commit': 'main', // session tabs, 2026-12-22: several keys in one write
      'layout.list': 'main',
      'layout.openExternal': 'main',
      'layout.setEnabledActions': 'main',
      'layout.pickFiles': 'main', // C7
      'layout.saveTextFile': 'main', // C11
      'layout.captureChords': 'main', // C11 (M5 fix wave: the chord capture sets the menu aside)
      'layout.quitWait': 'main', // C12: Quit when idle's wait
      'layout.quitWaitAnswer': 'main', // C12: its banner's Quit now and Cancel
      'layout.unsavedFiles': 'main', // E5: a window's dirty file tabs, for the quit question
      'layout.saveAllDone': 'main', // E5: a window's answer to the quit question's Save all
      'layout.captureRegion': 'main', // P3-G: Mark-up's still of a region the window draws
      'layout.nativeEdit': 'main', // P4-B2 K6: the Edit menu's Undo or Redo no editor in the page claimed, run natively
      'layout.openFile': 'main', // UX wave U6e: Open File…, the system's chooser, then main's grant
      'layout.frameFile': 'main', // UX wave U6b-2: a file frame's token, issued to the asking page
      'layout.releaseFrame': 'main', // UX wave U6b-2: its release by that page
      'layout.sealedFrame': 'main', // the Task Board's B7: a sealed frame's token, for a document the page hands
      'layout.codeFrame': 'main', // the mod client repair's U5: a code frame's token, for the modules the page hands
      'layout.openInApps': 'main', // UX wave U6b-4a: the apps Open in lists
      'layout.openIn': 'main', // UX wave U6b-4a: the hand-off, after main's files.admit
      'layout.ground': 'main', // mod client repair, U6: the page colour of a mod's look
      'layout.readDrawings': 'main', 'layout.keepDrawings': 'main', // what a session's mods had on screen
      'layout.zoom': 'main', // UX wave U6b-5b: the window's zoom, stepped, returned to 100 % or read
    });
  });

  it('a code frame takes its modules by name, bounded together', () => {
    const { input } = commands['layout.codeFrame'];
    const file = (size: number) => ({ key: 'surface:///a.ts', source: 'a'.repeat(size) });
    expect(input.safeParse({ files: [file(0)] }).success).toBe(true);
    expect(input.safeParse({ files: [file(FRAME_SOURCES_MAX - 1), file(1)] }).success).toBe(true);
    expect(input.safeParse({ files: [file(FRAME_SOURCES_MAX), file(1)] }).success).toBe(false);
    for (const files of [[], Array.from({ length: FRAME_FILES_MAX + 1 }, () => file(0)), [{ key: '', source: '' }], [{ ...file(0), url: 'x' }]]) expect(input.safeParse({ files }).success).toBe(false);
  });

  // Session tabs (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 7): the spaces' keys, and the write
  // that carries several keys at once; no key of main's own is refused here (main refuses those, `layout/store.ts`).
  it('names a key per space, and takes several keys in one write, a null among them for a key to drop', () => {
    for (const key of ['spaces', 'spaces.projected', 'space.@home', `space.${L}/app-1`]) expect(LayoutKeySchema.safeParse(key).success, key).toBe(true);
    for (const key of ['space.', 'space.a.b', 'spaces.other']) expect(LayoutKeySchema.safeParse(key).success, key).toBe(false);
    const { input } = commands['layout.commit'];
    expect(input.safeParse({ entries: [{ key: 'spaces', value: { any: 1 } }, { key: `space.${L}/app-1`, value: null }] }).success).toBe(true);
    expect(input.safeParse({ entries: [{ key: 'space.a.b', value: null }] }).success).toBe(false);
    expect(input.safeParse({ entries: [{ key: 'spaces', value: 1, also: 2 }] }).success).toBe(false);
  });

  // UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, Interfaces §D): a file frame's issue,
  // its release, and the event that a read for its token failed; a token is 32 lower-case hexadecimal characters
  it('carries a file frame’s issue, its release and the failure of a read for it as Interfaces §D shows them, and no token of another shape', () => {
    const TOKEN = '3f9c2b7e4d1a8c6f0e5b9a2d7c4f1e8b';
    const frameFile = commands['layout.frameFile'];
    expect(frameFile.input.safeParse({ appSessionId: 'app-1', path: '/w/invented/ledger.pdf' }).success).toBe(true);
    for (const input of [{ appSessionId: 'app-1', path: '' }, { appSessionId: 'app-1' }, { path: '/w/a.pdf' }, { appSessionId: 'app-1', path: '/w/a.pdf', named: true }, { appSessionId: 'app-1', path: '/w/a.pdf', raw: true }]) {
      expect(frameFile.input.safeParse(input).success, JSON.stringify(input)).toBe(false);
    }
    const url = `maws-artifact://${TOKEN}/ledger.pdf`;
    for (const framed of ['pdf', 'video', 'audio'] as const) expect(frameFile.output.safeParse({ status: 'ready', token: TOKEN, url, framed }).success, framed).toBe(true);
    expect(frameFile.output.safeParse({ status: 'ready', token: TOKEN, url, framed: 'html', neighbours: true }).success).toBe(true);
    expect(frameFile.output.safeParse({ status: 'ready', token: TOKEN, url, framed: 'html' }).success).toBe(true);
    for (const why of ['too-large', 'unserved', 'unframed'] as const) expect(frameFile.output.safeParse({ status: 'row', why }).success, why).toBe(true);
    for (const output of [
      { status: 'ready', token: TOKEN, url, framed: 'image' },
      { status: 'ready', token: TOKEN, url, framed: 'pdf', path: '/w/a.pdf' },
      { status: 'row', why: 'unplayable' },
      { status: 'row', why: 'too-large', token: TOKEN },
      { status: 'ready', url, framed: 'pdf' },
    ]) expect(frameFile.output.safeParse(output).success, JSON.stringify(output)).toBe(false);
    expect(commands['layout.releaseFrame'].input.safeParse({ token: TOKEN }).success).toBe(true);
    expect(commands['layout.releaseFrame'].output.safeParse(undefined).success).toBe(true);
    expect(events['layout.frameFailed'].safeParse({ token: TOKEN }).success).toBe(true);
    for (const token of [TOKEN.toUpperCase(), TOKEN.slice(1), `${TOKEN}0`, '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d', `${TOKEN.slice(0, 31)}g`, '']) {
      expect(frameFile.output.safeParse({ status: 'ready', token, url, framed: 'pdf' }).success, token).toBe(false);
      expect(commands['layout.releaseFrame'].input.safeParse({ token }).success, token).toBe(false);
      expect(events['layout.frameFailed'].safeParse({ token }).success, token).toBe(false);
    }
    expect(commands['layout.releaseFrame'].input.safeParse({ token: TOKEN, path: '/w/a.pdf' }).success).toBe(false);
    expect(events['layout.frameFailed'].safeParse({ token: TOKEN, path: '/w/a.pdf' }).success).toBe(false);
  });

  // UX wave U6e arrived with the chain (the U6b-2 document, "What this document assumes of landings in flight"): a frame
  // asked for a tab that holds the agent's mark carries `agent`, as that tab's reads do; nothing else is admitted
  it('takes agent on a file frame’s issue only as true', () => {
    const frameFile = commands['layout.frameFile'];
    expect(frameFile.input.safeParse({ appSessionId: 'app-1', path: '/w/invented/ledger.pdf', agent: true }).success).toBe(true);
    for (const agent of [false, 'true', 1, null]) {
      expect(frameFile.input.safeParse({ appSessionId: 'app-1', path: '/w/invented/ledger.pdf', agent }).success, JSON.stringify(agent)).toBe(false);
    }
  });

  // The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, J5): a sealed frame's document
  // is a string of at most SEALED_DOCUMENT_MAX bytes as UTF-8, and the answer is a token of a file frame's shape and its URL
  it('takes a sealed frame’s document up to its bound in UTF-8 bytes, and answers a token and its URL', () => {
    const sealed = commands['layout.sealedFrame'];
    expect(sealed.input.safeParse({ document: '' }).success).toBe(true);
    expect(sealed.input.safeParse({ document: 'a'.repeat(SEALED_DOCUMENT_MAX) }).success).toBe(true);
    expect(sealed.input.safeParse({ document: 'a'.repeat(SEALED_DOCUMENT_MAX + 1) }).success).toBe(false);
    // three bytes a character in UTF-8: the bound is the bytes', not the string's length
    expect(sealed.input.safeParse({ document: '가'.repeat(SEALED_DOCUMENT_MAX / 4) }).success).toBe(true);
    expect(sealed.input.safeParse({ document: '가'.repeat(Math.floor(SEALED_DOCUMENT_MAX / 3) + 1) }).success).toBe(false);
    for (const input of [{}, { document: 1 }, { document: '<p>', appSessionId: 'app-1' }, { html: '<p>' }]) expect(sealed.input.safeParse(input).success, JSON.stringify(input)).toBe(false);
    const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    expect(sealed.output.safeParse({ token: TOKEN, url: `maws-artifact://${TOKEN}/frame.html` }).success).toBe(true);
    for (const output of [{ token: TOKEN.toUpperCase(), url: 'x' }, { token: TOKEN }, { token: TOKEN, url: 'x', framed: 'html' }]) expect(sealed.output.safeParse(output).success, JSON.stringify(output)).toBe(false);
  });

  it('encodes no document longer than its bound, and none short enough to fit at three bytes a unit; only one between is counted', () => {
    const encode = vi.spyOn(TextEncoder.prototype, 'encode');
    try {
      expect(commands['layout.sealedFrame'].input.safeParse({ document: 'a'.repeat(SEALED_DOCUMENT_MAX * 4) }).success).toBe(false);
      expect(fitsSealedDocument('a'.repeat(SEALED_DOCUMENT_MAX + 1))).toBe(false);
      expect(fitsSealedDocument('가'.repeat(Math.floor(SEALED_DOCUMENT_MAX / 3)))).toBe(true);
      expect(encode, 'no encoding for a document the length alone decides').not.toHaveBeenCalled();
      expect(fitsSealedDocument('a'.repeat(SEALED_DOCUMENT_MAX))).toBe(true);
      expect(fitsSealedDocument('가'.repeat(Math.floor(SEALED_DOCUMENT_MAX / 3) + 1))).toBe(false);
      expect(encode).toHaveBeenCalledTimes(2);
    } finally {
      encode.mockRestore();
    }
  });

  // Edit ▸ Select All (sitting finding, 2026-09-30): the application menu's own item tells the page, with nothing to add
  it('carries the menu’s Select All to the page with an empty payload', () => {
    expect(events['layout.selectAll'].safeParse({}).success).toBe(true);
    expect(events['layout.selectAll'].safeParse({ target: 'terminal' }).success).toBe(false);
  });

  // P4-B2 K6 (D10): the Edit menu's Undo and Redo, to the page and, unclaimed, back to main; nothing but the op
  it('carries the Edit menu’s undo or redo to the page and back to main as one op, nothing else', () => {
    for (const op of ['undo', 'redo']) {
      expect(events['layout.edit'].safeParse({ op }).success).toBe(true);
      expect(commands['layout.nativeEdit'].input.safeParse({ op }).success).toBe(true);
    }
    expect(events['layout.edit'].safeParse({ op: 'cut' }).success).toBe(false);
    expect(events['layout.edit'].safeParse({}).success).toBe(false);
    expect(commands['layout.nativeEdit'].input.safeParse({ op: 'undo', target: 'page' }).success).toBe(false);
  });

  // C12 start: Quit when idle (C12 execution document, Interfaces "The quit question")
  it('carries the busy report main waits on, or null, and the banner’s two answers', () => {
    const report = { midTurn: 1, backgroundWork: 0, busyTerminals: 2, terminalsUnknown: false, unsavedFiles: [] /* E5 */ };
    expect(QuitWaitSchema.safeParse({ waiting: report }).success).toBe(true);
    expect(QuitWaitSchema.safeParse({ waiting: null }).success).toBe(true);
    expect(QuitWaitSchema.safeParse({ waiting: { ...report, busyTerminals: -1 } }).success).toBe(false);
    expect(commands['layout.quitWaitAnswer'].input.safeParse({ action: 'quitNow' }).success).toBe(true);
    expect(commands['layout.quitWaitAnswer'].input.safeParse({ action: 'restart' }).success).toBe(false);
  });
  // C12 end

  // C7 start: the dismissed near-limit banner keys (C7 execution document, Status line popovers and usage)
  it('holds usage.banners to fifty string keys', () => {
    expect(UsageBannersSchema.safeParse(['usage:a1:session:2026-09-28T16:09:59Z']).success).toBe(true);
    expect(UsageBannersSchema.safeParse(Array.from({ length: 51 }, (_, i) => `k${i}`)).success).toBe(false);
    expect(UsageBannersSchema.safeParse([1]).success).toBe(false);
  });
  // C7 end
});

// UX wave U13a (M1; the U13a plan's Interfaces §A; section, "As read"): every stored `main.tabs` this build reads becomes
// one strip, and the strip is stored as version 3 with one set under `none`, a value build F reads whole. Every id, title
// and path is invented.
describe('the one strip, read from and stored as main.tabs', () => {
  const OTHER = 'OtherMachineRef0000000' as MachineRef;
  const sid = (n: number, machine: MachineRef = L) => `${machine}/s${n}` as AppSessionId;
  const tabOf = (target: TabTarget, pinned = false) => ({ ...target, id: tabId(target), pinned }) as MainTabRef;
  const on = (n: number, machine: MachineRef = L, pinned = false) => tabOf({ kind: 'session', appSessionId: sid(n, machine) }, pinned);
  const file = (path: string) => tabOf({ kind: 'file', machine: L, path, line: null, appSessionId: null });
  const agent = (n: number, agentId: string) => tabOf({ kind: 'agent', appSessionId: sid(n), agentId: agentId as AgentId });
  const artifact = (artifactId: string) => tabOf({ kind: 'artifact', machine: L, artifactId });
  const channel = tabOf({ kind: 'channel', project: 'invented-channel' });
  const diagnostics = tabOf({ kind: 'diagnostics' });
  const closed = (tab: TabRef): ClosedTab => ({ tab, place: 'main', pane: 0, index: null }); // a stored history says only which tab closed
  const pane = <T extends TabRef>(tabs: T[], active: TabRef | null = tabs[0] ?? null) => ({ tabs, activeTabId: active?.id ?? '' });
  const SHOWING = 'smns:invented-alpha';
  const MACHINE_ROW = `machine:${OTHER}`;
  const BETA = 'remote:invented-beta';
  const GAMMA = `folder:${L}:invented-gamma`;
  const ids = (strip: Strip) => strip.panes.flatMap((p) => p.tabs.map((t) => t.id));
  const allIds = (main: LayoutMain) => Object.values(main.sets).flatMap((set) => set?.panes.flatMap((p) => p.tabs.map((t) => t.id)) ?? []);

  // A6's fixture: the set that was showing (a split, a pinned tab, a floating card); `none`; a machine's row; two
  // project rows, one with a pinned tab, a split and floating card of its own, and a tab the showing set also holds;
  // and a closed-tab history.
  const showing = {
    panes: [pane([on(1, L, true), on(2), file('/invented/alpha/notes.md')], on(2)), pane([on(3)])],
    focusedPane: 0, splitRatio: 0.62, floating: { sessionTabId: on(3).id },
  };
  const fiveSets = {
    version: 3,
    current: SHOWING,
    sets: {
      [SHOWING]: showing,
      none: { panes: [pane([artifact('invented-deck'), diagnostics], diagnostics)], focusedPane: 0, splitRatio: 0.5 },
      [MACHINE_ROW]: { panes: [pane([on(4, OTHER)])], focusedPane: 0, splitRatio: 0.5 },
      [BETA]: { panes: [pane([on(5, L, true), on(2), agent(5, 'agent-x')], agent(5, 'agent-x')), pane([on(6)])], focusedPane: 1, splitRatio: 0.3, floating: { sessionTabId: on(6).id } },
      [GAMMA]: { panes: [pane([on(7), channel], channel)], focusedPane: 0, splitRatio: 0.5 },
    },
    closedTabs: [on(8), file('/invented/alpha/old.md')],
  };

  it('opens a value of five sets with every tab once, the showing set as it was and the others after its tabs', () => {
    const stored = StoredMainSchema.parse(fiveSets) as LayoutMain;
    const { strip, merged, canonical } = stripOf(stored);
    expect(new Set(ids(strip))).toEqual(new Set(allIds(stored)));
    expect(ids(strip)).toHaveLength(new Set(ids(strip)).size);
    expect(strip).toEqual({
      panes: [
        pane([on(1, L, true), on(5, L, true), on(2), file('/invented/alpha/notes.md'), artifact('invented-deck'), diagnostics, on(4, OTHER), agent(5, 'agent-x'), on(6), on(7), channel], on(2)),
        pane([on(3)]),
      ],
      focusedPane: 0, splitRatio: 0.62, floating: { sessionTabId: on(3).id },
      closedTabs: [closed(on(8)), closed(file('/invented/alpha/old.md'))],
    });
    expect(merged).toBe(true);
    expect(canonical).toBe(false);
  });

  it('appends to the focused pane, makes none of the taken tabs active, and fills an empty strip with the first active', () => {
    const beta = { panes: [pane([on(4), on(5, L, true)], on(5, L, true))], focusedPane: 0, splitRatio: 0.5 };
    const main = (current: string, showingSet: unknown) => ({ version: 3, current, sets: { [SHOWING]: showingSet, [BETA]: beta }, closedTabs: [] }) as unknown as LayoutMain;
    const right = main(SHOWING, { panes: [pane([on(1)]), pane([on(2, L, true), on(3)], on(3))], focusedPane: 1, splitRatio: 0.5 });
    expect(stripOf(right).strip.panes).toEqual([pane([on(1)]), pane([on(2, L, true), on(5, L, true), on(3), on(4)], on(3))]);
    const empty = main(SHOWING, { panes: [pane([])], focusedPane: 0, splitRatio: 0.5 });
    expect(stripOf(empty)).toEqual({ strip: { panes: [pane([on(5, L, true), on(4)])], focusedPane: 0, splitRatio: 0.5, closedTabs: [] }, merged: true, canonical: false });
    // `current` naming no stored set: the strip starts empty, and every set's tabs are taken into it
    const absent = main(GAMMA, { panes: [pane([on(1)]), pane([on(2, L, true), on(3)], on(3))], focusedPane: 1, splitRatio: 0.5 });
    expect(stripOf(absent).strip).toEqual({ panes: [pane([on(2, L, true), on(5, L, true), on(1), on(3), on(4)])], focusedPane: 0, splitRatio: 0.5, closedTabs: [] });
  });

  it('reads version 1 as the strip it already is', () => {
    const v1: LayoutMainV1 = { version: 1, panes: [pane([on(1)]), pane([on(2)])], focusedPane: 1, splitRatio: 0.4, closedTabs: [on(3)] };
    expect(stripOf(v1)).toEqual({ strip: { panes: v1.panes, focusedPane: 1, splitRatio: 0.4, closedTabs: [closed(on(3))] }, merged: false, canonical: false });
  });

  // Session tabs, 2026-12-22 (Binding 7): the closed tabs are kept with their space (`space.<key>`), so `main.tabs` holds none.
  it('stores a strip as version 3 with one set under none and no closed tabs, which F’s reader reads whole and whose tabs read back unchanged', () => {
    const strips: Strip[] = [EMPTY_STRIP, stripOf(StoredMainSchema.parse(fiveSets) as LayoutMain).strip, { panes: [pane([on(1)]), pane([on(2)])], focusedPane: 1, splitRatio: 0.7, closedTabs: [] }];
    for (const strip of strips) {
      const stored = storedMain(strip);
      expect(stored.version).toBe(3);
      expect(stored.current).toBe('none');
      expect(Object.keys(stored.sets)).toEqual(['none']);
      expect('floating' in stored.sets.none!).toBe(strip.floating !== undefined);
      expect(LayoutMainSchema.parse(stored)).toEqual(stored);
      expect(StoredMainSchema.parse(stored)).toEqual(stored);
      expect(stripOf(stored)).toEqual({ strip: { ...strip, closedTabs: [] }, merged: false, canonical: true });
    }
    expect(storedMain(EMPTY_STRIP)).toEqual({ version: 3, current: 'none', sets: { none: { panes: [{ tabs: [], activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] });
  });

  it('calls a value with one project-keyed set, or an empty or repeated set beside none, neither merged nor canonical', () => {
    const set = { panes: [pane([on(1), on(2)], on(2))], focusedPane: 0, splitRatio: 0.5 };
    const projectKeyed = { version: 3, current: BETA, sets: { [BETA]: set }, closedTabs: [] } as unknown as LayoutMain;
    expect(stripOf(projectKeyed)).toEqual({ strip: { ...set, closedTabs: [] }, merged: false, canonical: false });
    const emptyBeside = { version: 3, current: 'none', sets: { none: set, [BETA]: { panes: [pane([])], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] } as unknown as LayoutMain;
    expect(stripOf(emptyBeside)).toEqual({ strip: { ...set, closedTabs: [] }, merged: false, canonical: false });
    const repeated = { ...emptyBeside, sets: { none: set, [BETA]: { panes: [pane([on(2)])], focusedPane: 0, splitRatio: 0.5 } } } as unknown as LayoutMain;
    expect(stripOf(repeated)).toEqual({ strip: { ...set, closedTabs: [] }, merged: false, canonical: false });
    // `current` naming an `Object.prototype` member reads no set through the prototype: the strip starts empty
    const inherited = StoredMainSchema.parse({ version: 3, current: 'constructor', sets: { none: set }, closedTabs: [] }) as LayoutMain;
    expect(stripOf(inherited)).toEqual({ strip: { panes: [pane([on(1), on(2)])], focusedPane: 0, splitRatio: 0.5, closedTabs: [] }, merged: true, canonical: false });
    const noneElsewhere = { version: 3, current: BETA, sets: { none: set }, closedTabs: [] } as unknown as LayoutMain;
    expect(stripOf(noneElsewhere).canonical).toBe(false);
    expect(stripOf({ version: 3, current: 'none', sets: {}, closedTabs: [] }).canonical).toBe(false);
  });
});

// UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, M3, Interfaces §A and §C): Files'
// tree, one state per session under a key of its own
// The owner, 2026-12-01: the side chat card's size, one for every side chat
describe('btw.size', () => {
  it('is a layout key that holds a width and a height in whole px, each null until dragged, and nothing else', () => {
    expect(LayoutKeySchema.safeParse('btw.size').success).toBe(true);
    expect(commands['layout.set'].input.safeParse({ key: 'btw.size', value: { version: 1, w: 420, h: null } }).success).toBe(true);
    expect(BtwSizeSchema.safeParse({ version: 1, w: 420, h: 300 }).success).toBe(true);
    expect(BtwSizeSchema.safeParse({ version: 1, w: null, h: null }).success).toBe(true);
    for (const value of [{ version: 1, w: 420.5, h: null }, { version: 1, w: 0, h: null }, { version: 1, w: 420 }, { version: 2, w: 420, h: 300 }, { version: 1, w: 420, h: 300, x: 1 }]) {
      expect(BtwSizeSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });
});

// The Task Board's B6, M4 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27, W17): the app's
// board view, its filters and its sort on each tab, under a key of its own whose value is the board's view schema
describe('taskBoard.view', () => {
  it('is a layout key whose value the board’s view schema reads', () => {
    expect(LayoutKeySchema.safeParse('taskBoard.view').success).toBe(true);
    expect(LayoutKeySchema.safeParse('taskBoard.other').success).toBe(false);
    const value = { version: 1, ...DEFAULT_BOARD_VIEW, open: { filters: { project: 'quayside', class: 'needed', tag: 'keys' }, sort: 'newest' } };
    expect(commands['layout.set'].input.safeParse({ key: 'taskBoard.view', value }).success).toBe(true);
    expect(BoardViewSchema.safeParse(value).success).toBe(true);
    expect(BoardViewSchema.safeParse({ ...value, search: 'proof' }).success, 'never the search').toBe(false);
  });
});

describe('files.tree', () => {
  const tree = { width: 260, folded: false, expanded: ['/r', '/r/src'] };
  it('is a layout key outside the panel namespace', () => {
    expect(LayoutKeySchema.safeParse('files.tree').success).toBe(true);
    expect(commands['layout.set'].input.safeParse({ key: 'files.tree', value: { version: 1, sessions: {} } }).success).toBe(true);
  });

  it('holds each session’s width (or null), fold and open folders, at most two hundred of them, and nothing else', () => {
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: { [at('app-a')]: tree, [at('app-b')]: { width: null, folded: true, expanded: [] } } }).success).toBe(true);
    const many = Array.from({ length: FILES_TREE_EXPANDED_MAX }, (_, i) => `/r/d${i}`);
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: { a: { ...tree, expanded: many } } }).success).toBe(true);
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: { a: { ...tree, expanded: [...many, '/r/one-more'] } } }).success).toBe(false);
    expect(FilesTreeSchema.safeParse({ version: 2, sessions: {} }).success).toBe(false);
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: {}, extra: true }).success).toBe(false);
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: { a: { ...tree, scrollTop: 0 } } }).success).toBe(false);
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: { a: { ...tree, width: 12.5 } } }).success).toBe(false);
    expect(FilesTreeSchema.safeParse({ version: 1, sessions: { a: { width: 260, expanded: [] } } }).success).toBe(false);
  });
});

// The Task Board's B3 M2 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18, Q1): the board is a page that
// carries its chosen task, and a build before it reads the stored page as none.
describe('the Task Board’s page', () => {
  it('carries the chosen task, a task id or null, and nothing else', () => {
    for (const task of ['t1', 't7', 't123', null]) expect(DestinationSchema.parse({ kind: 'taskBoard', task })).toEqual({ kind: 'taskBoard', task });
    for (const task of ['t0', 't07', '7', 'T7', 't7 ', '', 't-1']) expect(DestinationSchema.safeParse({ kind: 'taskBoard', task }).success, task).toBe(false);
    expect(DestinationSchema.safeParse({ kind: 'taskBoard' }).success, 'the task is always written').toBe(false);
    expect(DestinationSchema.safeParse({ kind: 'taskBoard', task: 't7', tab: 'closed' }).success, 'the tab is the view’s, not stored').toBe(false);
  });

  it('is stored under `destination` as any page is, and read by the schema of before this child as no page', () => {
    const stored = { version: 1, destination: { kind: 'taskBoard', task: 't7' } };
    expect(StoredDestinationSchema.parse(stored)).toEqual(stored);
    const before = z.strictObject({
      version: z.literal(1),
      destination: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('customize'), view: z.enum(['mine', 'discover']), show: z.enum(['all', 'plugins', 'skills', 'connectors']) }),
        z.strictObject({ kind: z.literal('library') }),
        z.strictObject({ kind: z.literal('projects') }),
      ]),
    });
    expect(before.safeParse(stored).success).toBe(false);
    expect(before.nullable().safeParse({ version: 1, destination: { kind: 'projects' } }).success, 'the old reader as it was').toBe(true);
  });

  // The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 3): the Mac a task is on
  it('names the machine of another Mac’s task alone: a build before it reads that page as none, and this Mac’s as ever', () => {
    const machine = 'mini-0000000000000b2';
    const theirs = { version: 1, destination: { kind: 'taskBoard', task: 't7', machine } };
    expect(StoredDestinationSchema.parse(theirs)).toEqual(theirs);
    expect(DestinationSchema.safeParse({ kind: 'taskBoard', task: 't7', machine: null }).success, 'never as null').toBe(false);
    const before = z.strictObject({ version: z.literal(1), destination: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('library') }), z.strictObject({ kind: z.literal('taskBoard'), task: z.string().regex(/^t[1-9][0-9]*$/).nullable() })]) });
    expect(before.safeParse(theirs).success).toBe(false);
    expect(before.safeParse({ version: 1, destination: { kind: 'taskBoard', task: 't7' } }).success).toBe(true);
  });
});
