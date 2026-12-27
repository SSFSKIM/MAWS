import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AppSessionId } from '../../graph/ids';
import type { MachineRef } from '../../machine/ref';
import { SEALED_DOCUMENT_MAX } from '../../sealed-frame/policy'; // the Task Board's B7
import { type ClosedTab, commands, type Destination, EMPTY_STRIP, type LayoutMain, LayoutMainSchema, type MainTabRef, pageAtStart, PanelPinnedSchema, PanelSessionStateSchema, retiredFront, storedMain, storedMainSchema, storedPanelSurfacesSchema, storedRegionsSchema, type Strip, stripOf, tabId, type TabRef, TabRefSchema, type TabTarget } from './layout'; // UX wave U13a: the strip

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

  // P5 O6 M2: version 1 reads lifted: a session's stack key, a context's project key and every context's session
  it('reads version 1 of the panel’s surfaces lifted to version 2, and version 2 as it is', () => {
    const value = { version: 2, stacks: { [at('app-a')]: ['files:1', 'terminal:1'], '@none': [] }, pinnedTools: ['files'], contexts: { [at('project-a')]: at('app-a'), none: at('app-b') } };
    const v1 = { version: 1, stacks: { 'app-a': ['files:1', 'terminal:1'], '@none': [] }, pinnedTools: ['files'], contexts: { 'project-a': 'app-a', none: 'app-b' } };
    expect(storedPanelSurfacesSchema(L).parse(v1)).toEqual(value);
    expect(storedPanelSurfacesSchema(L).parse(value)).toEqual(value);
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
  });

  // A throw would reject hydration's reads as a whole, so the store would never hydrate (nor persist); a malformed
  // value must fail validation and fall back to the default like any other invalid value.
  it('rejects a malformed main.tabs without throwing', () => {
    const stored = (panes: unknown) => ({ version: 1, panes, focusedPane: 0, splitRatio: 0.4, closedTabs: [] });
    for (const value of [stored([null]), stored([{ tabs: [null], activeTabId: 'x' }]), stored([{ tabs: [null, 'x', 3], activeTabId: 'x' }, 'pane']), stored('x'), null]) {
      expect(StoredMainSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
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

  // P3-G (§D5; the coordinator's condition, 2026-10-12): `main.tabs` keeps its version when a tab kind is added, so its
  // reader drops a tab of a kind it does not know (a later build's, after a downgrade) rather than failing the whole
  // value back to the default; the rest of the layout is kept, and the read warns once.
  describe('a stored main.tabs holding a tab of a kind this build does not know', () => {
    const later = (n: number) => ({ id: `library:${n}`, kind: 'library', shelf: n, pinned: false });
    const v3 = (panes: unknown[], over: object = {}) => ({ version: 3, current: at('proj-x'), sets: { [at('proj-x')]: { panes, focusedPane: 0, splitRatio: 0.4, ...over }, none: STORED_EMPTY.sets.none }, closedTabs: [] });
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    it('drops a pane the tab was alone in, focusing pane 0, and leaves one empty pane when nothing else was open', () => {
      const split = v3([{ tabs: [lifted(1)], activeTabId: lifted(1).id }, { tabs: [later(1)], activeTabId: 'library:1' }], { focusedPane: 1 });
      expect(StoredMainSchema.parse(split)).toEqual(v3([{ tabs: [lifted(1)], activeTabId: lifted(1).id }]));
      const alone = v3([{ tabs: [later(1)], activeTabId: 'library:1' }]);
      expect(StoredMainSchema.parse(alone)).toEqual(v3([{ tabs: [], activeTabId: '' }]));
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
