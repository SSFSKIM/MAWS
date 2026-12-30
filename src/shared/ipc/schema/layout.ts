// X2 `layout.*` (C5 execution document, Interfaces "X2 — `layout.*`"). C5 owns the namespace: a key/value store over
// main's `<userData>/layout.json` (§4.4 as amended; wave-2 ledger ruling 10), one opaque JSON value per key, whose
// shapes are defined here and validated by the reader. There is no `layout.changed`: the renderer is the only writer
// and hydrates from the snapshot. `window.main`, `library.exportFolder` and `window.zoom` are main's own keys and never
// cross IPC.
import * as z from 'zod';
import { AgentIdSchema, AppSessionIdSchema, ProjectIdSchema } from '../../graph/ids';
import { ACTION_IDS, type ActionId } from '../../keymap/actions';
import type { CommandSpec } from './common';
import { SAVED_TEXT_MAX } from '../../engine/saved-drawings';
import { CaptureAnswerSchema, CaptureRectSchema } from '../../markup/image'; // P3-G
// E4a start
import { BrowserTabIdSchema } from '../../browser/tab';
// E4a end
// P5 O6 M2
import { addressOf, isAddress } from '../../machine/address';
import { MachineRefSchema, type MachineRef } from '../../machine/ref';
import { OrgKeySchema } from '../../machine/org-key'; // P5 O6 M5
import { FRAME_FILES_MAX, FRAME_SOURCES_MAX } from '../../client-frame/protocol'; // the mod client repair's U5
import { FRAME_TOKEN } from '../../files/framed'; // UX wave U6b-2
import { SEALED_DOCUMENT_MAX } from '../../sealed-frame/policy'; // the Task Board's B7 (M4): a sealed frame's document

// UX wave U4a M3: the action ids' enum typed by a named interface. Inferred, each use printed every id twice into
// `REGISTRY`'s declaration (src/shared/ipc/registry.ts), which sits near what the compiler serializes; the wave's growing
// action table pushed it past (TS7056). An interface is printed by its name (a union or a type alias over one is not), so
// the table's size no longer reaches that declaration. The schema itself is the same.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the interface is the point: it is printed by name
export interface ActionIdSchemaType extends z.ZodType<ActionId, ActionId> {}
const ActionIdSchema: ActionIdSchemaType = z.enum(ACTION_IDS);

// W5 (§5.2 as amended 2026-10-01): the Overview is no longer a tab.
// A stored `main.tabs` that still holds its tab is read through `StoredMainSchema`, which drops it. W6 (E1): the
// Accounts tab retired the same way; its content is the top bar's usage popover. P3-G (§D5): that reader drops a tab of
// any kind this union does not name, so a kind is added without bumping `main.tabs`'s version.
//
// P5 O6 M2 (OX2; docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "The layout migration"): every id in a tab is
// an address (`<machine>/<id>`), and a `file` or `artifact` tab names its machine, since the same path or artifact id on
// two machines is two things; tab ids carry the machine too (`tabId`). Version 2's tabs held bare ids and no machine;
// `storedMainSchema(local)` reads them lifted with the local machine, since every id before O6 was its.
const SessionTabSchema = z.strictObject({ id: z.string(), kind: z.literal('session'), appSessionId: AppSessionIdSchema, pinned: z.boolean() });
const AgentTabSchema = z.strictObject({ id: z.string(), kind: z.literal('agent'),   appSessionId: AppSessionIdSchema, agentId: AgentIdSchema, pinned: z.boolean() });   // a child's transcript in the main area (C6 child variant); C8's drill-in stays in the panel
const FileTabV2Schema = z.strictObject({ id: z.string(), kind: z.literal('file'),    path: z.string(), line: z.number().int().nullable(), appSessionId: AppSessionIdSchema.nullable(), pinned: z.boolean() });
const DiffTabSchema = z.strictObject({ id: z.string(), kind: z.literal('diff'),    appSessionId: AppSessionIdSchema, ref: z.string(), pinned: z.boolean() });
const DiagnosticsTabSchema = z.strictObject({ id: z.literal('diagnostics'), kind: z.literal('diagnostics'), pinned: z.boolean() });
// UX wave U7b (O-40; docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M6 and Interfaces
// §G): the Settings, Artifacts library, Projects and Customize tabs retired. Settings is a dialog over the window, and
// the other three are pages beside the sidebar (`DestinationSchema`, below); a stored tab of any of the four is dropped at
// read, with no warning, as the Overview's is (`RETIRED_KINDS`), and `retiredFront` reads which of them was in front.
// P3-L (Decision Log 7, 8): one artifact in its kind's editor, one tab per artifact; the workspace's, not a session's
// (it follows the current tab set as the library does), pinnable like a file tab
const ArtifactTabV2Schema = z.strictObject({ id: z.string(), kind: z.literal('artifact'), artifactId: z.string(), pinned: z.boolean() });
// E4a start (X14): one of a session's browser tabs as a main tab; it restores to the Browser tool's empty state with
// the tab's last URL as a suggestion, never auto-loaded (the page itself lives in main, `<userData>/browser/tabs.json`)
const BrowserTabSchema = z.strictObject({ id: z.string(), kind: z.literal('browser'), appSessionId: AppSessionIdSchema, browserTabId: BrowserTabIdSchema, pinned: z.boolean() });
// E4a end
// P5 O6 M2 (M6's scene): a session tab in version 3 keeps its session's last-known title, so a tab of a machine whose
// records the page does not hold yet (one not loaded in this run) is still named; optional, so a tab written without it
// reads, and version 3 is unchanged otherwise.
const SessionTabV3Schema = SessionTabSchema.extend({ title: z.string().optional() });
// P5 O8 M7a (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §N): an org project's channel, one tab
// per project, keyed by the project's sminos id (its `smnsId`, the hub's project). Version 3 only, and no layout version:
// a build that doesn't know the kind drops the tab (`dropUnknownTabs`).
const ChannelTabSchema = z.strictObject({ id: z.string(), kind: z.literal('channel'), project: z.string().min(1), pinned: z.boolean() });
export const TabRefSchema = z.discriminatedUnion('kind', [
  SessionTabV3Schema, AgentTabSchema, FileTabV2Schema.extend({ machine: MachineRefSchema }), DiffTabSchema, DiagnosticsTabSchema,
  ArtifactTabV2Schema.extend({ machine: MachineRefSchema }), BrowserTabSchema, ChannelTabSchema,
]);
/** A tab in a kind that `main.tabs` holds, which every build since version 3 reads. */
export type MainTabRef = z.infer<typeof TabRefSchema>;
// A tool of the right sidebar while it stands in the main area (session tabs, 2026-12-22): `id` is the tool instance's
// (`PanelTabRef.id`), the same in either place, so a move changes the place and nothing else. Never in `main.tabs`,
// whose older readers would drop it: a space stores it (`@shared/layout/spaces`).
export const ToolTabSchema = z.strictObject({ id: z.string(), kind: z.literal('tool'), toolId: z.string(), pinned: z.boolean() });
export type ToolTabRef = z.infer<typeof ToolTabSchema>;
/** A tab of a space's main area. */
export type TabRef = MainTabRef | ToolTabRef;
const TabRefV2Schema = z.discriminatedUnion('kind', [
  SessionTabSchema, AgentTabSchema, FileTabV2Schema, DiffTabSchema, DiagnosticsTabSchema, ArtifactTabV2Schema, BrowserTabSchema,
]);
type TabRefV2 = z.infer<typeof TabRefV2Schema>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type TabTarget = DistributiveOmit<MainTabRef, 'id' | 'pinned'>; // what `openTab` is given

// Deterministic ids: a session has at most one tab across both panes.
export function tabId(tab: TabTarget): string {
  switch (tab.kind) {
    case 'session':
      return `session:${tab.appSessionId}`;
    case 'agent':
      return `agent:${tab.appSessionId}:${tab.agentId}`;
    case 'file':
      return `file:${tab.machine}:${tab.path}`; // P5 O6 M2: a ref holds no ':', so the path is all after the second
    case 'diff':
      return `diff:${tab.appSessionId}:${tab.ref}`;
    case 'diagnostics':
      return 'diagnostics';
    case 'artifact': // P3-L; P5 O6 M2: with its machine
      return `artifact:${tab.machine}:${tab.artifactId}`;
    // E4a start
    case 'browser':
      return `browser:${tab.appSessionId}:${tab.browserTabId}`;
    // E4a end
    case 'channel': // P5 O8 M7a: one per org project
      return `channel:${tab.project}`;
  }
}

// A pane holds at least one tab, except that the only pane may be empty (W5: with the Overview out of the strip, closing
// the last tab leaves an empty main area; `activeTabId` is '' then).
export const PaneStateSchema = z.strictObject({ tabs: z.array(TabRefSchema), activeTabId: z.string() });
/** A pane as `main.tabs` stores it, and as the layout store holds it. */
export type StoredPaneState = z.infer<typeof PaneStateSchema>;
export interface PaneState { tabs: TabRef[]; activeTabId: string }
export const PanelTabRefSchema = z.strictObject({ id: z.string(), toolId: z.string(), pinned: z.boolean() });      // X5: what C5 persists of a panel tab; C8 owns the rest
export type StoredPanelTabRef = z.infer<typeof PanelTabRefSchema>;
/** The `toolId` of a side tab that is a tab of the main area's kinds standing in the right sidebar; `tab` is that tab. */
export const TAB_TOOL_ID = 'tab';
/** A tab of the right sidebar: a tool instance, or (`tab` given) a tab of the main area's kinds, under the same id. */
export type PanelTabRef = StoredPanelTabRef & { tab?: MainTabRef };

// W11 (§5.1 as amended 2026-10-01, the owner's second look): the sidebar is Codex's flat tree, and `expandedProjects`
// lists the project rows open in place (a project id, or `'other'` for Other sessions), remembered across launches;
// every other row is collapsed. It replaces version 2's `openProject` (W5's drill-in: the open page becomes the one
// expanded project) and version 1's `collapsedProjects` and `collapsedSections` (read as nothing expanded).
// P5 O6 M5: a row is an org project's or a machine's (`OrgKeySchema`: `remote:…`, `machine:<ref>`, …), which replace
// project ids and `'other'`; an entry that is still a project's address, or `'other'`, is from before M5 and migrates
// once its machine's projects are known (`layout-model.ts`'s `rekeySets`). No version: every one is a string as before.
export const ProjectKeySchema = z.union([z.literal('other'), OrgKeySchema, ProjectIdSchema]);
export type ProjectKey = z.infer<typeof ProjectKeySchema>;
// Where the floating Overview stood, which Fleet replaced (2026-12-28). No surface reads it: it stays in every version of
// `regions`, and what is stored is written back, since an older build's strict reader refuses the value without it.
const OverviewRectSchema = z.strictObject({ x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() });
// P3-G (X30; the P3-G execution document, §D1.1): version 4 adds the panel's fourth state, `floating` (the panel takes
// the main column's place as maximized does and the floating card draws the shown session), and the card's size per
// panel tab it sits over (`floatingCard`: keyed by the panel tab's id, or 'summary' for the resting summary). Every
// writer goes through the layout store's `setPanel`, which keeps `floating` and `maximized` exclusive and both false
// while collapsed.
const PanelRegionSchema = z.strictObject({ width: z.number().int(), collapsed: z.boolean(), maximized: z.boolean(), floating: z.boolean() });
const PanelRegionV3Schema = z.strictObject({ width: z.number().int(), collapsed: z.boolean(), maximized: z.boolean() }); // versions 1 to 3
export const FloatingCardSizeSchema = z.strictObject({ w: z.number().int(), h: z.number().int() });
export type FloatingCardSize = z.infer<typeof FloatingCardSizeSchema>;
const SidebarRegionSchema = z.strictObject({ width: z.number().int(), collapsed: z.boolean(), sort: z.enum(['priority', 'recency']), expandedProjects: z.array(ProjectKeySchema) });
// P5 O6 M2: version 5 holds addresses: `expandedProjects`' project ids, and the session ids inside `floatingCard`'s
// main-tab keys (`main:<tab id>`). Version 4 is read through `storedRegionsSchema(local)`, lifted with the local machine.
const RegionsShape = {
  sidebar: SidebarRegionSchema,
  panel:   PanelRegionSchema,
  overview: OverviewRectSchema.nullable(),
  floatingCard: z.record(z.string(), FloatingCardSizeSchema) };
const LayoutRegionsSchema = z.strictObject({ version: z.literal(5), ...RegionsShape });                // key `regions`
export type LayoutRegions = z.infer<typeof LayoutRegionsSchema>;
const RegionsV4Schema = z.strictObject({ version: z.literal(4), ...RegionsShape });
const RegionsV3Schema = z.strictObject({ version: z.literal(3),
  sidebar: SidebarRegionSchema,
  panel:   PanelRegionV3Schema,
  overview: OverviewRectSchema.nullable() });
const RegionsV2Schema = z.strictObject({ version: z.literal(2),
  sidebar: z.strictObject({ width: z.number().int(), collapsed: z.boolean(), sort: z.enum(['priority', 'recency']), openProject: ProjectKeySchema.nullable() }),
  panel:   PanelRegionV3Schema,
  overview: OverviewRectSchema.nullable() });
const RegionsV1Schema = z.strictObject({ version: z.literal(1),
  sidebar: z.strictObject({ width: z.number().int(), collapsed: z.boolean(), sort: z.enum(['priority', 'recency']),
                            collapsedProjects: z.array(ProjectIdSchema), collapsedSections: z.array(z.enum(['pinned', 'other'])) }),
  panel:   PanelRegionV3Schema });
// What hydration reads from `regions`: the current shape, or an earlier version migrated (its widths, toggles, sort and
// Overview rect kept; version 2's open page expanded, version 1's tree collapsed; P3-G: not floating, no card sizes; P5 O6
// M2: every id lifted with the local machine).
const docked = (panel: z.infer<typeof PanelRegionV3Schema>): LayoutRegions['panel'] => ({ ...panel, floating: false });
export function storedRegionsSchema(local: MachineRef) {
  const lift = liftingWith(local);
  const fromV4 = ({ sidebar, panel, overview, floatingCard }: z.infer<typeof RegionsV4Schema>): LayoutRegions => ({
    version: 5,
    sidebar: { ...sidebar, expandedProjects: sidebar.expandedProjects.map(lift.projectKey) },
    panel,
    overview,
    floatingCard: Object.fromEntries(Object.entries(floatingCard).map(([key, size]) => [lift.cardKey(key), size])),
  });
  return z.union([
    LayoutRegionsSchema,
    RegionsV4Schema.transform(fromV4),
    RegionsV3Schema.transform(({ sidebar, panel, overview }) => fromV4({ version: 4, sidebar, panel: docked(panel), overview, floatingCard: {} })),
    RegionsV2Schema.transform(({ sidebar: { width, collapsed, sort, openProject }, panel, overview }) => fromV4({
      version: 4,
      sidebar: { width, collapsed, sort, expandedProjects: openProject === null ? [] : [openProject] },
      panel: docked(panel),
      overview,
      floatingCard: {},
    })),
    RegionsV1Schema.transform(({ sidebar: { width, collapsed, sort }, panel }) => fromV4({
      version: 4,
      sidebar: { width, collapsed, sort, expandedProjects: [] },
      panel: docked(panel),
      overview: null,
      floatingCard: {},
    })),
  ]);
}
// W12 (§5.2 as amended 2026-10-01, I3): a tab set per project. `sets` holds one pane layout per project with open tabs
// ('none': the tabs of sessions without a project, a New chat's before its project is chosen, and those of no session
// opened there); `current` is the set the strip shows, present in `sets` and possibly one empty pane; a tab id exists
// once across every set; the closed-tab history (⌘⇧T, newest last) is shared. Version 1, one pane layout, is read
// through `StoredMainSchema` and filed by project at hydration (the layout model's `fromV1`).
export const NO_PROJECT = 'none';
// P5 O6 M5: a set is an org project's or a machine's row's (`OrgKeySchema`); one keyed by a project's address is from
// before M5 and migrates as `ProjectKeySchema`'s entries do.
export const TabSetKeySchema = z.union([z.literal(NO_PROJECT), OrgKeySchema, ProjectIdSchema]);
export type TabSetKey = z.infer<typeof TabSetKeySchema>;
const TabSetShape = {
  panes: z.tuple([PaneStateSchema]).or(z.tuple([PaneStateSchema, PaneStateSchema])), focusedPane: z.union([z.literal(0), z.literal(1)]), splitRatio: z.number() };
// P4-B3 (X37; its Decision Log 1): `floating` names the session tab whose pane has yielded into the floating card; absent
// while docked (never written as null or undefined, so a docked set is the value it was before), and `splitRatio`, which
// a float never writes, is the ratio Dock returns. Version 2 is kept: an older build reading a set that floats rejects
// `main.tabs` and falls back to its default tabs. P4-B3x (P4 Decision Log 40): `foldedPanel` marks a float Expand made
// by also folding the right panel (`regions.panel.collapsed`), present only while that fold stands: the panel comes
// back when the float ends, unless the owner opened it meanwhile, which drops the mark (the layout store's
// `reconcileFold`). It persists as the float does, at the same downgrade cost.
const FloatingSchema = z.strictObject({ sessionTabId: z.string(), foldedPanel: z.literal(true).optional() });
export const TabSetSchema = z.strictObject({ ...TabSetShape, floating: FloatingSchema.optional() });
export type StoredTabSet = z.infer<typeof TabSetSchema>;
/** One or two panes of tabs, as the layout store holds them. */
export type TabSet = Omit<StoredTabSet, 'panes'> & { panes: [PaneState] | [PaneState, PaneState] };
const ClosedTabsSchema = z.array(TabRefSchema).max(10);
// P5 O6 M2: version 3 holds addresses (TabRefSchema above), and so do its `sets` keys and `current` that are project ids.
// The downgrade cost: an older build rejects version 3 and opens its default tabs, as it does for a set that floats (P4-B3).
export const LayoutMainSchema = z.strictObject({ version: z.literal(3), current: TabSetKeySchema,                // key `main.tabs`
  sets: z.partialRecord(TabSetKeySchema, TabSetSchema), closedTabs: ClosedTabsSchema });
export type LayoutMain = z.infer<typeof LayoutMainSchema>;
// Version 1 as hydration files it by project (the layout model's `fromV1`), its tabs lifted to version 3's.
export const LayoutMainV1Schema = z.strictObject({ version: z.literal(1), ...TabSetShape, closedTabs: ClosedTabsSchema });
export type LayoutMainV1 = z.infer<typeof LayoutMainV1Schema>;
// What versions 1 and 2 held as written: version 2's tabs (bare ids, no machine on a file or artifact tab).
const PaneV2Schema = z.strictObject({ tabs: z.array(TabRefV2Schema), activeTabId: z.string() });
const TabSetV2Shape = { panes: z.tuple([PaneV2Schema]).or(z.tuple([PaneV2Schema, PaneV2Schema])), focusedPane: TabSetShape.focusedPane, splitRatio: TabSetShape.splitRatio };
const TabSetV2Schema = z.strictObject({ ...TabSetV2Shape, floating: FloatingSchema.optional() });
const ClosedTabsV2Schema = z.array(TabRefV2Schema).max(10);
const LayoutMainV2Schema = z.strictObject({ version: z.literal(2), current: TabSetKeySchema, sets: z.partialRecord(TabSetKeySchema, TabSetV2Schema), closedTabs: ClosedTabsV2Schema });
const StoredMainV1Schema = z.strictObject({ version: z.literal(1), ...TabSetV2Shape, closedTabs: ClosedTabsV2Schema });

// ---- P5 O6 M2: lifting what a layout held before O6 -------------------------------------------------------------------
// Every id a layout held before O6 was the local machine's. Lifting is total, so a read never throws: an id already an
// address is kept (nothing before version 3 holds one), and so is an empty one (its schema refuses it).
// `regions.floatingCard`'s key for a main tab (the split's card, P4-B3): `main:<tab id>`.
export const MAIN_CARD_PREFIX = 'main:';
function liftingWith(local: MachineRef) {
  const id = <T extends string>(bare: T): T => (bare === '' || isAddress(bare) ? bare : addressOf(local, bare));
  const tab = (old: TabRefV2): MainTabRef => {
    switch (old.kind) {
      case 'session':
      case 'agent':
      case 'diff':
      case 'browser': {
        const next = { ...old, appSessionId: id(old.appSessionId) };
        return { ...next, id: tabId(next) };
      }
      case 'file': {
        const next = { ...old, appSessionId: old.appSessionId === null ? null : id(old.appSessionId), machine: local };
        return { ...next, id: tabId(next) };
      }
      case 'artifact': {
        const next = { ...old, machine: local };
        return { ...next, id: tabId(next) };
      }
      default:
        return old;
    }
  };
  // A main-tab id as version 2's `tabId` wrote it, rewritten as `tab` rewrites the tab it names.
  const tabIdOf = (old: string): string => {
    const colon = old.indexOf(':');
    if (colon === -1) return old;
    const kind = old.slice(0, colon);
    const rest = old.slice(colon + 1);
    switch (kind) {
      case 'session':
        return `session:${id(rest)}`;
      case 'agent':
      case 'diff':
      case 'browser': {
        const at = rest.indexOf(':');
        return at === -1 ? old : `${kind}:${id(rest.slice(0, at))}${rest.slice(at)}`;
      }
      case 'file':
      case 'artifact':
        return `${kind}:${local}:${rest}`;
      default:
        return old;
    }
  };
  const setKey = (key: TabSetKey): TabSetKey => (key === NO_PROJECT ? key : id(key));
  const panes = <P extends StoredPaneState[]>(old: z.infer<typeof PaneV2Schema>[], renamed: Map<string, string>): P =>
    old.map((pane) => {
      const tabs = pane.tabs.map((before) => {
        const after = tab(before);
        renamed.set(before.id, after.id);
        return after;
      });
      return { tabs, activeTabId: renamed.get(pane.activeTabId) ?? pane.activeTabId };
    }) as P;
  const set = ({ floating, ...old }: z.infer<typeof TabSetV2Schema>): StoredTabSet => {
    const renamed = new Map<string, string>();
    const next = { ...old, panes: panes<StoredTabSet['panes']>(old.panes, renamed) };
    return floating === undefined ? next : { ...next, floating: { ...floating, sessionTabId: renamed.get(floating.sessionTabId) ?? floating.sessionTabId } };
  };
  return {
    main: (v2: z.infer<typeof LayoutMainV2Schema>): LayoutMain => ({
      version: 3,
      current: setKey(v2.current),
      sets: Object.fromEntries(Object.entries(v2.sets).flatMap(([key, value]) => (value === undefined ? [] : [[setKey(key as TabSetKey), set(value)]]))),
      closedTabs: v2.closedTabs.map(tab),
    }),
    v1: ({ panes: old, closedTabs, ...rest }: z.infer<typeof StoredMainV1Schema>): LayoutMainV1 => ({ ...rest, panes: panes<LayoutMainV1['panes']>(old, new Map()), closedTabs: closedTabs.map(tab) }),
    projectKey: (key: z.infer<typeof ProjectKeySchema>): z.infer<typeof ProjectKeySchema> => (key === 'other' ? key : id(key)),
    cardKey: (key: string): string => (key.startsWith(MAIN_CARD_PREFIX) ? `${MAIN_CARD_PREFIX}${tabIdOf(key.slice(MAIN_CARD_PREFIX.length))}` : key),
    id,
    tabIdOf,
  };
}
// ---- end P5 O6 M2 -----------------------------------------------------------------------------------------------------
// What hydration reads from `main.tabs`, either version: a tab whose kind this build does not name is dropped from the
// panes and the closed-tab history (a pane it leaves empty goes, focusing pane 0; a pane whose active tab it was
// activates its first tab), and everything else is kept. That covers the retired kinds, the Overview's (every layout
// before W5 held it), the Accounts tab's (W6) and UX wave U7b's four (Settings, the Artifacts library, Projects and
// Customize), and, since P3-G (§D5; the coordinator's condition, 2026-10-12), a
// later build's kind read after a downgrade: one unknown tab no longer fails the whole value back to the default. A
// read that drops a kind other than a retired one warns once. A tab of a known kind that breaks its schema still fails
// the read. The rewrite is total: a pane or tab that is not an object passes through untouched for the schema to
// reject, because a throw here would fail hydration's reads as a whole instead of falling back to the default.
type Entries = { tabs: unknown[]; activeTabId?: unknown };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const KNOWN_KINDS: ReadonlySet<unknown> = new Set(TabRefSchema.options.map((option) => option.shape.kind.value));
const RETIRED_KINDS: ReadonlySet<unknown> = new Set(['overview', 'accounts', 'settings', 'artifacts', 'projects', 'customize']);
const hasTabs = (pane: unknown): pane is Entries => isRecord(pane) && Array.isArray(pane.tabs);
const idOf = (tab: unknown) => (isRecord(tab) ? tab.id : undefined);

// One pane layout (version 1's value, or one of version 2's sets) without the tabs `keep` refuses.
function keepTabs(layout: unknown, keep: (tab: unknown) => boolean): unknown {
  if (!isRecord(layout) || !Array.isArray(layout.panes)) return layout;
  let emptied = false;
  const panes = (layout.panes as unknown[]).flatMap((pane) => {
    if (!hasTabs(pane)) return [pane];
    const tabs = pane.tabs.filter(keep);
    if (tabs.length === pane.tabs.length) return [pane];
    if (tabs.length === 0) {
      emptied = true;
      return [];
    }
    const active = tabs.some((t) => idOf(t) === pane.activeTabId) ? pane.activeTabId : (idOf(tabs[0]) ?? '');
    return [{ ...pane, tabs, activeTabId: active }];
  });
  if (!emptied) return { ...layout, panes };
  return { ...layout, panes: panes.length > 0 ? panes : [{ tabs: [], activeTabId: '' }], focusedPane: 0 };
}

function dropUnknownTabs(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const dropped: string[] = [];
  const keep = (tab: unknown) => {
    if (!isRecord(tab) || typeof tab.kind !== 'string' || KNOWN_KINDS.has(tab.kind)) return true;
    if (!RETIRED_KINDS.has(tab.kind)) dropped.push(tab.kind);
    return false;
  };
  const rewritten = isRecord(value.sets)
    ? { ...value, sets: Object.fromEntries(Object.entries(value.sets).map(([key, set]) => [key, keepTabs(set, keep)])) }
    : (keepTabs(value, keep) as Record<string, unknown>);
  const closedTabs = Array.isArray(value.closedTabs) ? (value.closedTabs as unknown[]).filter(keep) : value.closedTabs;
  if (dropped.length > 0) console.warn(`[layout] dropped ${dropped.length} tab(s) of unknown kind: ${[...new Set(dropped)].join(', ')}`);
  return { ...rewritten, closedTabs };
}

// P3-L (M6b; Decision Log 10, 18d): E2's `deliverable` tab (X14), retired at the cutover, reads as the `artifact` tab of
// the same id (the record's id is the artifact's), pinned as it was and active where it was, in the panes and the
// closed-tab history alike; one whose artifact is already open (as an artifact tab, or as an earlier deliverable tab)
// goes, since a tab id exists once across every set. `main.tabs` keeps its version.
type DeliverableTab = { id: string; kind: 'deliverable'; deliverableId: string; pinned: boolean };
const isDeliverableTab = (tab: unknown): tab is DeliverableTab =>
  isRecord(tab) && tab.kind === 'deliverable' && typeof tab.id === 'string' && typeof tab.deliverableId === 'string' && typeof tab.pinned === 'boolean';

function convertDeliverableTabs(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const layouts = isRecord(value.sets) ? Object.values(value.sets) : [value];
  const open = new Set<unknown>(); // every open tab's id that is not a deliverable's, then each converted one kept
  for (const layout of layouts) {
    if (!isRecord(layout) || !Array.isArray(layout.panes)) continue;
    for (const pane of layout.panes as unknown[]) if (hasTabs(pane)) for (const tab of pane.tabs) if (!isDeliverableTab(tab)) open.add(idOf(tab));
  }
  const converted = new WeakSet<object>();
  const convert = (tab: unknown): unknown => {
    if (!isDeliverableTab(tab)) return tab;
    // version 2's artifact tab, as its `tabId` wrote it (P5 O6 M2: a deliverable tab is older than version 3, so it reads lifted)
    const next = { id: `artifact:${tab.deliverableId}`, kind: 'artifact', artifactId: tab.deliverableId, pinned: tab.pinned };
    converted.add(next);
    return next;
  };
  const convertLayout = (layout: unknown): unknown => {
    if (!isRecord(layout) || !Array.isArray(layout.panes)) return layout;
    const panes = (layout.panes as unknown[]).map((pane) => {
      if (!hasTabs(pane)) return pane;
      const tabs = pane.tabs.map(convert);
      const active = pane.tabs.findIndex((tab) => idOf(tab) === pane.activeTabId);
      return { ...pane, tabs, activeTabId: active === -1 ? pane.activeTabId : idOf(tabs[active]) };
    });
    return keepTabs({ ...layout, panes }, (tab) => {
      if (!isRecord(tab) || !converted.has(tab)) return true;
      if (open.has(tab.id)) return false;
      open.add(tab.id);
      return true;
    });
  };
  const rewritten = isRecord(value.sets) ? { ...value, sets: Object.fromEntries(Object.entries(value.sets).map(([key, set]) => [key, convertLayout(set)])) } : (convertLayout(value) as Record<string, unknown>);
  if (!Array.isArray(value.closedTabs)) return rewritten;
  const closed = new Set<unknown>();
  const closedTabs = (value.closedTabs as unknown[]).map(convert).filter((tab) => {
    if (!isRecord(tab) || !converted.has(tab)) return true;
    if (closed.has(tab.id)) return false;
    closed.add(tab.id);
    return true;
  });
  return { ...rewritten, closedTabs };
}

// What hydration reads from `main.tabs` (P5 O6 M2): version 3 as it is; version 2 lifted to version 3, and version 1's
// tabs lifted for `fromV1` to file, with the local machine.
export function storedMainSchema(local: MachineRef) {
  const lift = liftingWith(local);
  return z.preprocess(
    (value) => dropUnknownTabs(convertDeliverableTabs(value)),
    z.union([LayoutMainSchema, LayoutMainV2Schema.transform(lift.main), StoredMainV1Schema.transform(lift.v1)]),
  );
}
// P3-L (whole-branch review; Decision Log 10): E2's `deliverables` panel tool is the `artifacts` tool from the cutover. A
// stored tab of it reads as an Artifacts tab with its own instance id, place and pin, so the selection still names it;
// one in a list that already holds an Artifacts tab (a single-instance tool) goes, the selection following the kept one.
const isPanelRef = (tab: unknown): tab is { id: string; toolId: string } => isRecord(tab) && typeof tab.id === 'string' && typeof tab.toolId === 'string';
function convertDeliverablesRefs(tabs: unknown): { tabs: unknown; renamed: Map<string, string> } {
  const renamed = new Map<string, string>(); // a dropped tab's id to the kept Artifacts tab's
  if (!Array.isArray(tabs)) return { tabs, renamed };
  const kept = (tabs as unknown[]).find((tab) => isPanelRef(tab) && tab.toolId === 'artifacts') as { id: string } | undefined;
  let keptId = kept?.id;
  const next = (tabs as unknown[]).flatMap((tab) => {
    if (!isPanelRef(tab) || tab.toolId !== 'deliverables') return [tab];
    if (keptId !== undefined) {
      renamed.set(tab.id, keptId);
      return [];
    }
    keptId = tab.id;
    return [{ ...tab, toolId: 'artifacts' }];
  });
  return { tabs: next, renamed };
}
export const PanelPinnedSchema = z.preprocess((value) => convertDeliverablesRefs(value).tabs, z.array(PanelTabRefSchema));   // key `panel.pinned`: the global pins (D-10)
export const PanelSessionStateSchema = z.preprocess((value) => {
  if (!isRecord(value)) return value;
  const { tabs, renamed } = convertDeliverablesRefs(value.tabs);
  return { ...value, tabs, ...(typeof value.activeTabId === 'string' && renamed.has(value.activeTabId) ? { activeTabId: renamed.get(value.activeTabId) } : {}) };
}, z.strictObject({ tabs: z.array(PanelTabRefSchema), activeTabId: z.string().nullable() }));   // key `panel.<appSessionId>`
export interface PanelSessionState { tabs: PanelTabRef[]; activeTabId: string | null }
export const WindowStateSchema = z.strictObject({ bounds: z.strictObject({ x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() }),
                                                  maximized: z.boolean(), fullscreen: z.boolean() });              // key `window.main`, main only, never crosses IPC
export type WindowState = z.infer<typeof WindowStateSchema>;

// A set with nothing open: one empty pane (W5), which is also what a set's last tab closing leaves.
export const EMPTY_TAB_SET: StoredTabSet = { panes: [{ tabs: [], activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 };

// ---- UX wave U13a: one strip (docs/doperpowers/specs/2026-11-12-ux-wave/U13-tabs-new-chat-groups.md, "The strip", "As
// stored", "As read"; the U13a plan's Interfaces §A) -----------------------------------------------------------------
// The strip is the one set of open main tabs for the window, as the layout store holds it. It is stored as `main.tabs`
// version 3 with exactly one set, under `none` (root UC-14): a value build F (`f1852de3a`) writes itself and reads whole
// with the schemas above, which this landing does not change.

/** A closed tab, kept for Reopen closed tab: where it stood (`pane`: in the right sidebar, 1 is the lower group; `index` in its row, null: after the tab in front), and a tool's params. */
export interface ClosedTab { tab: TabRef; place: 'main' | 'side'; pane: 0 | 1; index: number | null; params?: unknown }
/** The strip, as the layout store holds it: a space's main area, with the tabs closed in that space, newest last. */
export type Strip = TabSet & { closedTabs: ClosedTab[] };
export const EMPTY_STRIP: Strip = { ...EMPTY_TAB_SET, closedTabs: [] };

// The strip without the tools standing in it, whose kind no reader of `main.tabs` knows.
function mainKinds(strip: TabSet): StoredTabSet {
  const kept = strip.panes.map((pane, index) => {
    const tabs = pane.tabs.filter((tab): tab is MainTabRef => tab.kind !== 'tool');
    return { index, tabs, activeTabId: tabs.some((tab) => tab.id === pane.activeTabId) ? pane.activeTabId : (tabs[0]?.id ?? '') };
  }).filter((pane) => pane.tabs.length > 0);
  const panes = kept.map(({ tabs, activeTabId }): StoredPaneState => ({ tabs, activeTabId }));
  if (panes.length === 0) return EMPTY_TAB_SET;
  if (panes.length === 1) return { panes: [panes[0]], focusedPane: 0, splitRatio: strip.splitRatio };
  return { ...strip, panes: [panes[0], panes[1]] };
}

/** What `main.tabs` is written as (UC-14): version 3, `current` none, one set under none. */
export function storedMain(strip: TabSet): LayoutMain {
  const { panes, focusedPane, splitRatio, floating } = mainKinds(strip);
  const set: StoredTabSet = floating === undefined ? { panes, focusedPane, splitRatio } : { panes, focusedPane, splitRatio, floating };
  return { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: set }, closedTabs: [] };
}

/**
 * One strip from what `storedMainSchema(local)` parsed. The set `current` names is the strip as it was (an empty strip
 * when no such set is stored; version 1's one layout is its own); every other set's tabs follow, in key order and left
 * pane before right, at the end of the focused pane: unpinned ones after its last tab, pinned ones after its last pinned
 * tab, none of them active unless that pane was empty. A tab whose id the strip already holds is skipped; the other
 * sets' splits and floating cards go; `closedTabs` is kept. Nothing is repaired here (`repairMain` runs after).
 * `merged`: a tab was taken from another set (the upgrade's notice). `canonical`: the value already has the stored
 * form's envelope, version 3 with `none` the only set and `current`, whatever its tabs (hydration writes it otherwise).
 */
export function stripOf(stored: LayoutMain | LayoutMainV1): { strip: Strip; merged: boolean; canonical: boolean } {
  const closed = stored.closedTabs.map((tab): ClosedTab => ({ tab, place: 'main', pane: 0, index: null }));
  if (stored.version === 1) {
    const { panes, focusedPane, splitRatio } = stored;
    return { strip: { panes, focusedPane, splitRatio, closedTabs: closed }, merged: false, canonical: false };
  }
  const keys = Object.keys(stored.sets) as TabSetKey[];
  const canonical = stored.current === NO_PROJECT && keys.length === 1 && keys[0] === NO_PROJECT;
  // An own key only: `current` may name an `Object.prototype` member (the key schemas admit `constructor`), and a
  // `current` that names no own set starts an empty strip.
  const { floating, ...base }: StoredTabSet = (Object.hasOwn(stored.sets, stored.current) ? stored.sets[stored.current] : undefined) ?? EMPTY_TAB_SET;
  const held = new Set(base.panes.flatMap((pane) => pane.tabs.map((tab) => tab.id)));
  const taken: MainTabRef[] = [];
  for (const key of keys) {
    if (key === stored.current) continue;
    for (const pane of stored.sets[key]?.panes ?? []) {
      for (const tab of pane.tabs) {
        if (held.has(tab.id)) continue;
        held.add(tab.id);
        taken.push(tab);
      }
    }
  }
  const strip: Strip = { ...base, ...(floating === undefined ? {} : { floating }), closedTabs: closed };
  if (taken.length === 0) return { strip, merged: false, canonical };
  const focused = base.panes[base.focusedPane];
  const at = focused === undefined ? 0 : base.focusedPane;
  const pane = focused ?? base.panes[0];
  const pinnedEnd = pane.tabs.findLastIndex((tab) => tab.pinned) + 1;
  const tabs = [...pane.tabs.slice(0, pinnedEnd), ...taken.filter((tab) => tab.pinned), ...pane.tabs.slice(pinnedEnd), ...taken.filter((tab) => !tab.pinned)];
  const panes = [...base.panes] as PaneState[];
  panes[at] = { tabs, activeTabId: pane.tabs.length === 0 ? tabs[0].id : pane.activeTabId };
  return { strip: { ...strip, panes: panes as TabSet['panes'] }, merged: true, canonical };
}
// ---- end UX wave U13a ----------------------------------------------------------------------------------------------

// Widths are the X7 tokens `--sidebar-w` and `--panel-w`. UX wave U13a: `main` is the layout store's empty strip, not a
// stored value (what `main.tabs` holds is `storedMain` of a strip).
export const LAYOUT_DEFAULTS: { regions: LayoutRegions; main: Strip; panelPinned: PanelTabRef[] } = {
  regions: {
    version: 5,
    sidebar: { width: 240, collapsed: false, sort: 'priority', expandedProjects: [] },
    panel: { width: 380, collapsed: false, maximized: false, floating: false },
    overview: null,
    floatingCard: {},
  },
  main: EMPTY_STRIP,
  panelPinned: [],
};

// C8a start: the panel summary's collapsed sections (C8a execution document, Interfaces *Layout key
// `summary.sections`*), written by `stores/summary.ts`; an absent key means every section expanded. Outside the
// `panel.` namespace on purpose: C5's hydration reads every `panel.<x>` key as a session's list.
// P3-L (M6b): E2's `deliverables` section is the `artifacts` section from the cutover; a value stored before it reads
// its collapsed `deliverables` as `artifacts`, keeping version 1.
const SUMMARY_SECTIONS = ['environment', 'push', 'subagents', 'background', 'sources', 'plugins' /* R1 */, 'artifacts' /* E2's deliverables; P3-L */] as const;
export type SummarySection = (typeof SUMMARY_SECTIONS)[number];
const renameDeliverablesSection = (value: unknown): unknown =>
  isRecord(value) && Array.isArray(value.collapsed) ? { ...value, collapsed: (value.collapsed as unknown[]).map((section) => (section === 'deliverables' ? 'artifacts' : section)) } : value;
export const SummarySectionsSchema = z.preprocess(renameDeliverablesSection, z.strictObject({ version: z.literal(1), collapsed: z.array(z.enum(SUMMARY_SECTIONS)) }));   // key `summary.sections`
export type SummarySections = z.infer<typeof SummarySectionsSchema>;
// C8a end

// C10 start: the Terminal tabs "Attach in a terminal tab" opened, by session and background job (C10 execution
// document, M5), so a reloaded or reopened window finds the job's tab (its shell survives, re-adopted under the tab id)
// instead of opening a second `claude attach`; the Terminal tab's own params are not persisted. Written by
// `sessions/attach.ts`; entries whose tab the layout no longer lists are dropped at the next write.
export const AttachTabSchema = z.strictObject({ tabId: z.string(), appSessionId: AppSessionIdSchema, jobId: z.string() });
export type AttachTab = z.infer<typeof AttachTabSchema>;
// P5 O6 M2: version 2's `appSessionId`s are addresses; version 1 reads lifted with the local machine.
const AttachTabsSchema = z.strictObject({ version: z.literal(2), tabs: z.array(AttachTabSchema) });   // key `sessions.attachTabs`
export const storedAttachTabsSchema = (local: MachineRef) => {
  const lift = liftingWith(local);
  return z.union([
    AttachTabsSchema,
    z.strictObject({ version: z.literal(1), tabs: z.array(AttachTabSchema) }).transform(({ tabs }): z.infer<typeof AttachTabsSchema> => ({
      version: 2,
      tabs: tabs.map((tab) => ({ ...tab, appSessionId: lift.id(tab.appSessionId) })),
    })),
  ]);
};
// C10 end

// P4-B3 start (its Decision Log 22; X5 as amended, additive): what a panel tool persists of a tab, by panel tab id
// (`setPanelParams`; the Artifacts tool's record, so a relaunch shows it again), opaque here and validated by the tool that
// reads it back as a restored instance's `init.params`; and the pin selection while no session is in view, which no
// `panel.<appSessionId>` key holds. Both outside the `panel.` namespace (hydration reads every `panel.<x>` key as a
// session's list), each at its own version 1, no X15 slot.
export const PanelParamsSchema = z.strictObject({ version: z.literal(1), params: z.record(z.string(), z.unknown()) });   // key `panelTools.params`
export const PanelActiveNoSessionSchema = z.strictObject({ version: z.literal(1), activeTabId: z.string().nullable() });   // key `panelTools.activeNoSession`
// P4-B3 end

// UX2-L: the two visible tools per session (or '@none'), icon-row preferences, and the last session shown per project.
// Refs, tool params and keep-across-session tab pins remain in their existing keys. Missing scopes derive the old
// activeTabId; an explicitly empty stack instead shows the summary. Live refs and sessions are checked at derivation.
// P5 O6 M2: version 2 holds addresses: `stacks`' session keys (not '@none'), and `contexts`' tab-set keys that are project
// ids (not 'none') and its sessions. Version 1 reads lifted with the local machine.
const PanelSurfacesShape = {
  stacks: z.record(z.string(), z.array(z.string()).max(2)),
  pinnedTools: z.array(z.string()),
  contexts: z.record(z.string(), AppSessionIdSchema),
};
const PanelSurfacesSchema = z.strictObject({ version: z.literal(2), ...PanelSurfacesShape });
export type PanelSurfaces = z.infer<typeof PanelSurfacesSchema>;
export const NO_SESSION_SCOPE = '@none'; // a `stacks` key: the panel while no session is in view
export const storedPanelSurfacesSchema = (local: MachineRef) => {
  const lift = liftingWith(local);
  return z.union([
    PanelSurfacesSchema,
    z.strictObject({ version: z.literal(1), ...PanelSurfacesShape }).transform(({ stacks, pinnedTools, contexts }): PanelSurfaces => ({
      version: 2,
      stacks: Object.fromEntries(Object.entries(stacks).map(([scope, ids]) => [scope === NO_SESSION_SCOPE ? scope : lift.id(scope), ids])),
      pinnedTools,
      contexts: Object.fromEntries(Object.entries(contexts).map(([key, session]) => [key === NO_PROJECT ? key : lift.id(key), lift.id(session)])),
    })),
  ]);
};

// UX wave U8b start (docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md, Interfaces §A; the wave's UC-14):
// three keys beside the schemas above, which stay as build F reads them (F keeps a key it does not know and never reads
// it). Each is outside the `panel.` namespace, which hydration reads as one session's list.
// Key `cards.open`: which of the three folding cards are open, per device. Absent: `CARDS_OPEN_DEFAULT`.
export const CARD_IDS = ['environment', 'context', 'connectors'] as const;
export type CardId = (typeof CARD_IDS)[number];
export const CardsOpenSchema = z.strictObject({ version: z.literal(1), open: z.array(z.enum(CARD_IDS)) });   // key `cards.open`
export const CARDS_OPEN_DEFAULT: readonly CardId[] = []; // the quiet cards stand folded, each saying its one fact in its heading
// Key `panelTools.widths`: the side column's two remembered widths, for a column showing Review, Files or the browser
// (`wide`) and for any other (`narrow`); null: never dragged, the automatic width applies.
export const PanelWidthsSchema = z.strictObject({ version: z.literal(1), wide: z.number().int().nullable(), narrow: z.number().int().nullable() });   // key `panelTools.widths`
export type PanelWidths = z.infer<typeof PanelWidthsSchema>;
// Key `panelTools.groups`: the lower group of each scope that has one, keyed as `panelTools.surfaces.stacks` is. `tabs`:
// the lower group's tab ids, the one in view (or last in view, while the column is hidden) first; never empty. `share`:
// the lower group's part of the column's height. `stacks` decides which tabs are in view (Interfaces §A's reading rule).
export const LowerGroupSchema = z.strictObject({ tabs: z.array(z.string()).min(1), share: z.number().min(0.2).max(0.8) });
export type LowerGroup = z.infer<typeof LowerGroupSchema>;
export const PanelGroupsSchema = z.strictObject({ version: z.literal(1), lower: z.record(z.string(), LowerGroupSchema) });   // key `panelTools.groups`
export type PanelGroups = z.infer<typeof PanelGroupsSchema>;
export const PANEL_GROUPS_DEFAULT: PanelGroups = { version: 1, lower: {} };
// UX wave U8b end

// Session tabs, 2026-12-22 (key `panes.places`): where the person had each mod's pane, by session, plugin and pane id
// (`engine-surface/pane-places.ts`). `group`: the main area's pane or the sidebar's group, first or second. `front` is absent
// for a pane that was closed; `heir`: the tab that came to front as this one went.
export const PaneSpotSchema = z.strictObject({ place: z.enum(['main', 'side']), group: z.union([z.literal(0), z.literal(1)]), index: z.number().int().nonnegative(), front: z.boolean().optional(), heir: z.string().nullable().optional() });
export type PaneSpot = z.infer<typeof PaneSpotSchema>;
export const PANE_SESSIONS_MAX = 100;
export const PANES_PER_SESSION_MAX = 20;
export const PanePlacesSchema = z.strictObject({ version: z.literal(1), sessions: z.record(z.string(), z.record(z.string(), PaneSpotSchema)) });
export type PanePlaces = z.infer<typeof PanePlacesSchema>;

export const LayoutKeySchema = z.union([
  z.literal('regions'), z.literal('main.tabs'), z.literal('panel.pinned'), z.string().regex(/^panel\.[^.]+$/), z.literal('window.main'),
  // P4-B3 start
  z.literal('panelTools.params'), z.literal('panelTools.activeNoSession'), z.literal('panelTools.surfaces'),
  // P4-B3 end
  // C8a start
  z.literal('summary.sections'),
  // C8a end
  // C7 start
  z.literal('usage.banners'),
  // C7 end
  // C10 start
  z.literal('sessions.attachTabs'),
  // C10 end
  z.literal('sidebar.people'), // P5 O8 M5: SidebarPeopleSchema
  z.literal('sidebar.hidden'), // UX wave U7 (O-16): SidebarHiddenSchema
  z.literal('sidebar.view'), // the attention sidebar: SidebarViewSchema
  z.literal('fleet.view'), // the Fleet page: FleetViewSchema
  z.literal('cards.open'), z.literal('panelTools.widths'), z.literal('panelTools.groups'), // UX wave U8b: the three above
  z.literal('library.exportFolder'), // UX wave U5: ExportFolderSchema, main's own key
  z.literal('destination'), // UX wave U7b (O-40): StoredDestinationSchema
  z.literal('files.tree'), // UX wave U6b-1 (M3): FilesTreeSchema
  z.literal('agents.tree'), // the right sidebar: AgentsTreeSchema; an older build never asks for it
  z.literal('window.zoom'), // UX wave U6b-5b: WindowZoomSchema, main's own key
  z.literal('mods.looks'), // mod client repair, U6: ModLooksSchema
  z.literal('btw.size'), // the owner, 2026-12-01: BtwSizeSchema
  z.literal('machines.departed'), // RW11 H3: DepartureMarkSchema (../../machine/departures.ts), how far the layout was told of the org's machines; an older build never asks for it
  z.literal('projects.open'), // OpenProjectSchema; an older build never asks for it
  z.literal('spaces'), z.literal('spaces.projected'), z.string().regex(/^space\.[^.]+$/), // session tabs: `@shared/layout/spaces`
  z.literal('panes.places'), // session tabs: PanePlacesSchema
  z.literal('taskBoard.view'), // the Task Board's B6 M4: BoardViewSchema (src/shared/task-board/view.ts), the board's list's filters and sort; an older build never asks for it
]);
// P5 O8 M5 (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The People toggle"): the sidebar rows (org projects'
// and machines' row keys) whose People toggle is on, written by `stores/people.ts`; an absent key means every toggle off.
// A key of its own rather than a field of `SidebarRegionSchema`, which an older build would fail to parse.
export const SidebarPeopleSchema = z.strictObject({ version: z.literal(1), on: z.array(z.string()) });   // key `sidebar.people`
export type SidebarPeople = z.infer<typeof SidebarPeopleSchema>;
// Mod client repair, U6 (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md): the mods whose look the person
// turned off, by plugin name, and what they chose of a look's sound; written by `look/choices.ts`. Absent: every look
// draws, and none is heard.
export const LOOK_VOLUMES = ['low', 'medium', 'high'] as const;
export type LookVolume = (typeof LOOK_VOLUMES)[number];
export const ModLooksSchema = z.strictObject({   // key `mods.looks`
  version: z.literal(1),
  off: z.array(z.string()),
  sound: z.strictObject({ on: z.boolean(), ambience: z.boolean(), volume: z.enum(LOOK_VOLUMES) }),
});
export type ModLooks = z.infer<typeof ModLooksSchema>;
// The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): which of its two
// views shows, the Attention view's open lists, the project open in the Projects view (a row's key) and that project's
// open lists. Written by `sidebar/view.ts`; an absent or unreadable value is the default. A key of its own, so the build
// before this one goes on reading and writing `regions.sidebar` as it does.
export const SidebarViewSchema = z.strictObject({
  version: z.literal(1),
  view: z.enum(['attention', 'projects']),
  open: z.array(z.enum(['attention', 'working', 'snoozed', 'quiet', 'completed'])),
  project: z.string().min(1).nullable(),
  inProject: z.array(z.enum(['snoozed', 'quiet', 'completed'])),
});   // key `sidebar.view`
export type SidebarView = z.infer<typeof SidebarViewSchema>;
export const SIDEBAR_VIEW_DEFAULT: SidebarView = { version: 1, view: 'attention', open: ['attention'], project: null, inProject: [] };
// The Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "The page"). `columns`: the blocks as they stand,
// a list of columns for each number of columns the page was as wide as, so a window made narrow and wide again finds its
// own; `folded`, the blocks folded to their heads; `open`, a block's lists that are open besides the two that always are;
// the teams open in the sidebar and on the page, by their leads. Written by `fleet-page/view.ts`.
export const FleetViewSchema = z.strictObject({
  version: z.literal(1),
  columns: z.record(z.string(), z.array(z.array(z.string()))),
  folded: z.array(z.string()),
  open: z.record(z.string(), z.array(z.enum(['snoozed', 'quiet', 'completed', 'resting']))), // `resting`: what is in Working and does not run
  sidebarTeams: z.array(z.string()),
  pageTeams: z.array(z.string()),
});   // key `fleet.view`
export type FleetView = z.infer<typeof FleetViewSchema>;
export const FLEET_VIEW_DEFAULT: FleetView = { version: 1, columns: {}, folded: [], open: {}, sidebarTeams: [], pageTeams: [] };
// The sessions an earlier build hid from its sidebar until their next turn: session address → when, and since when its
// entry was armed. This build writes no entry and leaves the key as it is for that build; it reads it once a start and
// hands it over as snoozed sessions (`sidebar/take-hidden.ts`).
export const SidebarHiddenSchema = z.strictObject({
  version: z.literal(1),
  hidden: z.record(z.string().min(1), z.strictObject({ at: z.string(), armedAt: z.string().nullable() })),
});   // key `sidebar.hidden`
export type SidebarHidden = z.infer<typeof SidebarHiddenSchema>;
// UX wave U5 (l6-artifacts-20; docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, decision 14): the folder
// the last export saved to, where the next export's dialog opens, also after a relaunch. Main's own key, as `window.main`
// is: written by main after each export's copy and never read or written across IPC (src/main/layout/store.ts).
export const ExportFolderSchema = z.strictObject({ path: z.string().min(1) });   // key `library.exportFolder`
export type ExportFolder = z.infer<typeof ExportFolderSchema>;
// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, decisions 23 and 24; Interfaces §G): the
// window's zoom, every app window's one factor, in the in-app browser's steps between the two bounds. Main's own key,
// written by main alone (`src/main/zoom.ts`) and absent at 100 %, so a profile never zoomed holds no new key; build F and
// build M never ask for it and their main keeps it through its own writes. The window asks main for the factor and hears
// it change (`layout.zoom`, `layout.zoomChanged`); the bounds are here so the window's handlers read the same two.
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
export const WindowZoomSchema = z.strictObject({ version: z.literal(1), factor: z.number().min(ZOOM_MIN).max(ZOOM_MAX) });   // key `window.zoom`
export type WindowZoom = z.infer<typeof WindowZoomSchema>;
export const ZoomToSchema = z.enum(['in', 'out', 'actual', 'current']);
export type ZoomTo = z.infer<typeof ZoomToSchema>;
// UX wave U7b, O-40 (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, Interfaces §F and
// §G; the wave's UC-12): the page open beside the sidebar in place of the tabs, a place that is not a tab. Stored while a
// page is open and deleted when none is; build F never asks for the key and its main keeps it through its own writes.
// The Settings dialog is never stored.
export const DestinationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('customize'), view: z.enum(['mine', 'discover']), show: z.enum(['all', 'plugins', 'skills', 'connectors']) }),
  z.strictObject({ kind: z.literal('library') }),
  // `project`: the group (a project's row key, or the chats with no project) whose list of sessions the page shows; absent,
  // the grid. It is kept under a key of its own (`projects.open`), since the build before it reads this one strictly.
  z.strictObject({ kind: z.literal('projects'), project: z.string().min(1).optional() }),
  z.strictObject({ kind: z.literal('pulls') }), // the Pull requests page; a build before it reads it as no page, as it does the board's
  // The Task Board's B3 M2 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18, Q1): the board, with the
  // task whose card it shows (null: the list), as Customize carries its view. A stored value of this kind is read by a
  // build before it as no page (this union is strict), and hydration falls back to the tabs.
  // The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 3): `machine`, the Mac the
  // task is on, written only for another Mac's task and never as null, since a build before it reads a destination with a
  // member it does not know as no page.
  // RW11 H1: one of the person's other machines; a build before it reads it as no page. RW10 G11: `view`, its setup beside
  // this Mac's, written only for that, since a build before it reads a member it doesn't know as no page either.
  z.strictObject({ kind: z.literal('machine'), ref: MachineRefSchema, view: z.literal('customize').optional(),
    add: z.enum(['all', 'plugins', 'skills', 'connectors']).optional() /* RW10 G11 P6: Discover for that machine, at this kind; written with `view` alone */ }),
  z.strictObject({ kind: z.literal('taskBoard'), task: z.string().regex(/^t[1-9][0-9]*$/).nullable(), machine: MachineRefSchema.optional() }),
]);
export type Destination = z.infer<typeof DestinationSchema>;
export const StoredDestinationSchema = z.strictObject({ version: z.literal(1), destination: DestinationSchema });   // key `destination`; absent: the tabs show
export const OpenProjectSchema = z.strictObject({ version: z.literal(1), project: z.string().min(1) });   // key `projects.open`; absent: the Projects page shows its grid

// UX wave U7b (M6, decision 3; Interfaces §F, "At hydration", and §G): a stored `main.tabs` read before its retired tabs
// are dropped. The set that was showing (version 1's value is its own), that set's focused pane, and the tab its
// `activeTabId` names: a Customize tab at its section (`mcp` as `connectors`; any other section as Plugins, Customize's
// own default), and Projects and the library each its page.
const CUSTOMIZE_SHOW: Readonly<Record<string, Extract<Destination, { kind: 'customize' }>['show']>> = { plugins: 'plugins', skills: 'skills', mcp: 'connectors' };
/** What a stored value's tab in front was, read before retired kinds are dropped: the page of a Customize, Projects or Artifacts tab; 'settings' for a Settings tab; null for anything else. Total: it never throws. */
export function retiredFront(stored: unknown): { page: Destination } | 'settings' | null {
  if (!isRecord(stored) || (stored.version !== 1 && stored.version !== 2 && stored.version !== 3)) return null;
  const sets = stored.sets;
  const layout = stored.version === 1 ? stored : isRecord(sets) && typeof stored.current === 'string' && Object.hasOwn(sets, stored.current) ? sets[stored.current] : null;
  if (!isRecord(layout) || !Array.isArray(layout.panes)) return null;
  const pane: unknown = layout.panes[layout.focusedPane === 1 ? 1 : 0];
  if (!hasTabs(pane)) return null;
  const tab = pane.tabs.find((entry) => idOf(entry) === pane.activeTabId);
  if (!isRecord(tab)) return null;
  switch (tab.kind) {
    case 'settings':
      return 'settings';
    case 'customize':
      return { page: { kind: 'customize', view: 'mine', show: (typeof tab.section === 'string' && Object.hasOwn(CUSTOMIZE_SHOW, tab.section) ? CUSTOMIZE_SHOW[tab.section] : undefined) ?? 'plugins' } };
    case 'projects':
      return { page: { kind: 'projects' } };
    case 'artifacts':
      return { page: { kind: 'library' } };
    default:
      return null;
  }
}
/** The page hydration opens by rules 3 to 5 of "At hydration". Pure. */
export function pageAtStart(input: { rawMain: unknown; canonical: boolean; stored: Destination | null }): Destination | null {
  const front = retiredFront(input.rawMain);
  if (front === 'settings') return null; // rule 3: a Settings tab in front opens none, and no stored page over it
  if (front !== null) return front.page; // rule 3: a Customize, Projects or Artifacts tab in front opens its page (A8)
  return input.canonical ? input.stored : null; // rules 4 and 5: the stored page over tabs of the stored form's shape
}
export type LayoutKey = z.infer<typeof LayoutKeySchema>;
// UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, M3 and Interfaces §A and §C): Files'
// tree at the left of every Files tab, one state per session (keyed by its address): the tree column's width (null: the
// default), whether it is folded away, and the folders open, oldest opened first, at most the 200 opened last. Written by
// `tools/code/files/tree-state.ts`; an absent or invalid value is every session's default. A key of its own, which build F
// never asks for and its main keeps whole through its own writes.
export const FILES_TREE_EXPANDED_MAX = 200;
export const FilesTreeSchema = z.strictObject({
  version: z.literal(1),
  sessions: z.record(z.string(), z.strictObject({ width: z.number().int().nullable(), folded: z.boolean(), expanded: z.array(z.string()).max(FILES_TREE_EXPANDED_MAX) })),
});   // key `files.tree`
export type FilesTree = z.infer<typeof FilesTreeSchema>;
// The right sidebar (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md): how the person left each session's tree of
// agents, in its card and its panel: the branches open, oldest opened first; the card's own fold and its earlier agents,
// null where they never chose. Written by `tools/agents/open-agents.ts`, the sessions changed last kept; absent or invalid:
// every branch closed. A key of its own, which an older build never asks for and its main keeps whole.
export const AGENTS_TREE_BRANCHES_MAX = 200;
export const AGENTS_TREE_SESSIONS_MAX = 200;
export const AgentsTreeSchema = z.strictObject({
  version: z.literal(1),
  sessions: z.array(z.strictObject({ session: z.string(), open: z.array(z.string()).max(AGENTS_TREE_BRANCHES_MAX), card: z.boolean().nullable(), earlier: z.boolean().nullable() })).max(AGENTS_TREE_SESSIONS_MAX), // oldest changed first
});   // key `agents.tree`
export type AgentsTree = z.infer<typeof AgentsTreeSchema>;
// The owner, 2026-12-01: the side chat card's size, one for every side chat (`side/btw-size.ts`), in px as dragged; null in
// either: not dragged, that side at the card's default. Absent or invalid: both at the default. A key of its own, which an
// older build never asks for and its main keeps whole through its own writes.
export const BtwSizeSchema = z.strictObject({ version: z.literal(1), w: z.number().int().positive().nullable(), h: z.number().int().positive().nullable() });   // key `btw.size`
export type BtwSize = z.infer<typeof BtwSizeSchema>;

// C7 start: the composer's file picker and the near-limit banners' dismissals (C7 execution document, Interfaces "X2
// additions"). Unless picked for upload, a file carries its bytes (base64) only for an image up to 20 MiB or a PDF up to 32 MiB; anything
// else is answered by path alone (the renderer then mentions it). `kind: 'directory'` answers the chosen directory with
// mediaType `inode/directory` and no data. Key `usage.banners`: the dismissed banner keys, newest last.
export const PickedFileSchema = z.strictObject({ path: z.string(), name: z.string(), bytes: z.number().int(), mediaType: z.string().nullable(), data: z.string().nullable() });
export type PickedFile = z.infer<typeof PickedFileSchema>;
// E11: `pathsOnly` answers every file by path alone, its bytes never read (the Question sheet keeps only paths)
export const PickFilesInputSchema = z.strictObject({ kind: z.enum(['files', 'photos', 'directory']), directory: z.string().nullable(), multiple: z.boolean(), pathsOnly: z.boolean().optional(), upload: z.boolean().optional() });
export type PickFilesInput = z.infer<typeof PickFilesInputSchema>;
const c7Commands = {
  'layout.pickFiles': { input: PickFilesInputSchema, output: z.strictObject({ files: z.array(PickedFileSchema) }), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C7 end

// C11 start: the export widget's Save as… (C11 execution document, Interfaces "X2 additions"): a save dialog at
// ~/Downloads/<defaultName>, written through a temporary file and a rename; `saved: false` on cancel.
const c11Commands = {
  'layout.saveTextFile': {
    input: z.strictObject({ defaultName: z.string().min(1).max(255), text: z.string().max(64 * 1024 * 1024) }),
    output: z.union([z.strictObject({ saved: z.literal(true), path: z.string() }), z.strictObject({ saved: z.literal(false) })]),
    owner: 'main',
  },
  // The Settings tab's chord capture (M5 fix wave): while `active`, the window's application menu gives up its key
  // equivalents (webContents.setIgnoreMenuShortcuts), so a chord another action holds reaches the capture instead.
  'layout.captureChords': { input: z.strictObject({ active: z.boolean() }), output: z.void(), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C11 end

// C12 start: "Quit when idle" (C12 execution document, Interfaces "The quit question"): main holds the quit and the
// page shows the banner. `layout.quitWait` answers, and emits on every change, the busy report main is waiting on (null
// when it is not waiting); `layout.quitWaitAnswer` is the banner's Quit now or Cancel.
export const BusyReportSchema = z.strictObject({ midTurn: z.number().int().nonnegative(), backgroundWork: z.number().int().nonnegative(), busyTerminals: z.number().int().nonnegative(), terminalsUnknown: z.boolean(),
  // E5 start: the absolute paths of every window's dirty file tabs, sorted (E5 execution document, M5)
  unsavedFiles: z.array(z.string()),
  // E5 end
});
const QuitWaitSchema = z.strictObject({ waiting: BusyReportSchema.nullable() });
export type QuitWait = z.infer<typeof QuitWaitSchema>;
const c12Commands = {
  'layout.quitWait': { input: z.void(), output: QuitWaitSchema, owner: 'main' },
  'layout.quitWaitAnswer': { input: z.strictObject({ action: z.enum(['quitNow', 'cancel']) }), output: z.void(), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C12 end

// E5 start: the quit guard and unsaved files (E5 execution document, Interfaces "The quit guard and unsaved files (M5)").
// `layout.unsavedFiles` is a window's whole dirty set, sent on every change of it; main keeps one set per window and
// forgets it when the window navigates or closes. `layout.saveAll` (an event) asks every window to save its dirty file
// tabs; `layout.saveAllDone` is a window's answer once every save ended, listing the tabs not clean afterwards.
const e5Commands = {
  'layout.unsavedFiles': { input: z.strictObject({ paths: z.array(z.string()) }), output: z.void(), owner: 'main' },
  'layout.saveAllDone': {
    input: z.strictObject({ requestId: z.string(), failed: z.array(z.strictObject({ path: z.string(), message: z.string() })) }),
    output: z.void(),
    owner: 'main',
  },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// E5 end

// P3-G start (§D4.1): Mark-up's still of a region the renderer draws (an iframe included, which the compositor paints):
// the sender window's own page captured at the rect, under the comment crop's caps; `image: null` when nothing of the
// rect is inside the window or the capture failed.
const p3gCommands = {
  'layout.captureRegion': { input: z.strictObject({ rect: CaptureRectSchema }), output: CaptureAnswerSchema, owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// P3-G end

// P4-B2 start (K6; docs/doperpowers/plans/2026-10-21-p4-b2-slides-boards.md, D10): Edit ▸ Undo and Redo, the application
// menu's own items (src/main/menu.ts). `layout.edit` tells the app page holding the focus which was chosen; an editor that
// claims the page's focused element (a deck's or a design's stage, a slide text box on it, the deck's notes) runs it on
// its own stack, and otherwise the page asks main for the native command in itself (`layout.nativeEdit`), as the role
// items ran it.
export const EditOpSchema = z.enum(['undo', 'redo']);
export type EditOp = z.infer<typeof EditOpSchema>;
export const MenuEditSchema = z.strictObject({ op: EditOpSchema });
export type MenuEdit = z.infer<typeof MenuEditSchema>;
const p4b2Commands = {
  'layout.nativeEdit': { input: MenuEditSchema, output: z.void(), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// P4-B2 end

// UX wave U6e start (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §C; decisions 3, 14 and 18):
// Open File…, the system's chooser for one file, run by main on the asking app window, then main's own `files.grant` for
// the session. Answered with the real path the daemon granted (what the tab opens), a cancel, or a refusal: `not-a-file`
// for a folder or a package, `unavailable` when the chooser or the grant failed (a daemon of an older build among them).
export const OpenFileOutputSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('opened'), path: z.string() }),
  z.strictObject({ status: z.literal('cancelled') }),
  z.strictObject({ status: z.literal('refused'), reason: z.enum(['not-a-file', 'unavailable']) }),
]);
export type OpenFileOutput = z.infer<typeof OpenFileOutputSchema>;
const u6eCommands = {
  'layout.openFile': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: OpenFileOutputSchema, owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// UX wave U6e end

// UX wave U6b-2 start (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, Interfaces §D): a PDF, an HTML
// page, a video or a sound a session's path names, drawn in a frame. `layout.frameFile` issues a token to the asking page
// (`maws-artifact://<token>/<the file's base name>`, the one path it answers) or answers why its file shows a row
// instead; `layout.releaseFrame` releases one of that page's tokens; the event `layout.frameFailed` tells the owning page
// alone that a read for one of its live tokens failed. Main's own, outside the wire's manifest; no layout key.
const FrameTokenSchema = z.string().regex(FRAME_TOKEN);
const u6b2Commands = {
  'layout.frameFile': {
    // agent: the asking tab holds the agent's mark (UX wave U6e, decision 19), so main's reads for the frame carry it as
    // the tab's own reads do. open (UX wave U6f, Decision Log 26): the person opened the protected folder the path lies in
    // on another machine, sent under the same test as `files.read`'s, from an app page alone (main's guard); main passes
    // it into the copy's act there and nowhere else
    // binding (RW9 F3): in place of a session, the folder that machine opened for a chat not started yet
    input: z
      .strictObject({ appSessionId: AppSessionIdSchema.optional(), path: z.string().min(1), agent: z.literal(true).optional(), open: z.literal(true).optional(), binding: z.string().min(1).optional() })
      .refine(({ appSessionId, binding }) => (appSessionId === undefined) !== (binding === undefined), 'a frame is of a session’s file or of a folder’s'),
    output: z.discriminatedUnion('status', [
      // neighbours: present exactly for 'html' (M5, decision 14)
      z.strictObject({ status: z.literal('ready'), token: FrameTokenSchema, url: z.string(), framed: z.enum(['pdf', 'html', 'video', 'audio']), neighbours: z.boolean().optional() }),
      z.strictObject({ status: z.literal('row'), why: z.enum(['too-large', 'unserved', 'unframed']) }),
    ]),
    owner: 'main',
  },
  'layout.releaseFrame': { input: z.strictObject({ token: FrameTokenSchema }), output: z.void(), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// UX wave U6b-2 end
// The Task Board's B7 start (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, J5): a sealed frame. The
// asking page hands main a document it composed, at most SEALED_DOCUMENT_MAX bytes as UTF-8, and main answers a token of
// its file frames whose one address serves that document from memory under the sealed frame's policy; the page releases
// it with `layout.releaseFrame`, as any token. Neutral: the board and the question sheet frame through it alike.
// A UTF-8 encoding takes 1 to 3 bytes for each UTF-16 code unit. So a string longer than the bound is refused by its
// length alone, one whose every unit could take 3 bytes and still fit is taken by its length alone, and only a string
// between the two is encoded and counted: no oversize document is ever encoded.
function fitsSealedDocument(document: string): boolean {
  if (document.length > SEALED_DOCUMENT_MAX) return false;
  if (document.length * 3 <= SEALED_DOCUMENT_MAX) return true;
  return new TextEncoder().encode(document).length <= SEALED_DOCUMENT_MAX;
}
export const SealedDocumentSchema = z.string().refine(fitsSealedDocument, `at most ${SEALED_DOCUMENT_MAX} bytes as UTF-8`);
const b7Commands = {
  'layout.sealedFrame': { input: z.strictObject({ document: SealedDocumentSchema }), output: z.strictObject({ token: FrameTokenSchema, url: z.string() }), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// The Task Board's B7 end
// The mod client repair's U5 start (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md): a code frame. The page
// hands main the modules a mod's live drawings run, each under the key its importers name, and main answers a token whose
// address serves the document that runs them in a worker with no network; released with `layout.releaseFrame`, as any.
const u5Commands = {
  'layout.codeFrame': {
    input: z.strictObject({
      files: z.array(z.strictObject({ key: z.string().min(1).max(4096), source: z.string() })).min(1).max(FRAME_FILES_MAX)
        .refine((files) => files.reduce((sum, { source }) => sum + source.length, 0) <= FRAME_SOURCES_MAX, `at most ${FRAME_SOURCES_MAX} characters together`),
    }),
    output: z.strictObject({ token: FrameTokenSchema, url: z.string() }),
    owner: 'main',
  },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// The mod client repair's U5 end
// UX wave U6b-4a start (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, Interfaces §A): "Open in". The apps
// found installed on this Mac, in the menu's order (Terminal and Finder always), and the hand-off of a file (at a line) or
// of the session's working folder to one of them. Main launches with the path the daemon admits (`files.admit`), never
// with the window's; a refusal is an answer with the sentence the window shows.
export const OPEN_IN_APP_IDS = ['vscode', 'vscodeInsiders', 'cursor', 'windsurf', 'zed', 'xcode', 'terminal', 'iterm', 'ghostty', 'finder'] as const;
export const OpenInAppIdSchema = z.enum(OPEN_IN_APP_IDS);
export type OpenInAppId = z.infer<typeof OpenInAppIdSchema>;
export const OpenInAppSchema = z.strictObject({ id: OpenInAppIdSchema, name: z.string() });
export type OpenInApp = z.infer<typeof OpenInAppSchema>;
export const OpenInInputSchema = z.strictObject({ appSessionId: AppSessionIdSchema, app: OpenInAppIdSchema, path: z.string().optional(), line: z.number().int().min(1).optional() });
export type OpenInInput = z.infer<typeof OpenInInputSchema>;
export const OpenInOutputSchema = z.discriminatedUnion('opened', [z.strictObject({ opened: z.literal(true) }), z.strictObject({ opened: z.literal(false), message: z.string() })]);
export type OpenInOutput = z.infer<typeof OpenInOutputSchema>;
const u6b4aCommands = {
  'layout.openInApps': { input: z.strictObject({}), output: z.strictObject({ apps: z.array(OpenInAppSchema) }), owner: 'main' },
  'layout.openIn': { input: OpenInInputSchema, output: OpenInOutputSchema, owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// UX wave U6b-4a end
// UX wave U6b-5b start (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, S3; Interfaces §G): a step of the
// window's zoom, its return to 100 % or its reading (`current`), answered with the factor; every app page hears a change.
// Main's own, outside the wire's manifest
const u6b5bCommands = {
  'layout.zoom': { input: z.strictObject({ to: ZoomToSchema }), output: z.strictObject({ factor: z.number() }), owner: 'main' },
  // Mod client repair, U6: the page colour of the look the window wears, behind the page while it draws; null: MAWS's own.
  // Kept by nobody: a window opens in MAWS's own and is told again.
  'layout.ground': { input: z.strictObject({ color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable() }), output: z.strictObject({}), owner: 'main' },
  // What a session's mods last had on screen (`@shared/engine/saved-drawings`), kept across a restart of the app; null:
  // none. `session` is the page's name for it, its address, a key here as in `LayoutKeySchema`: an id's schema would send
  // another machine's session there.
  'layout.readDrawings': { input: z.strictObject({ session: z.string().min(1).max(256) }), output: z.strictObject({ text: z.string().nullable() }), owner: 'main' },
  'layout.keepDrawings': { input: z.strictObject({ session: z.string().min(1).max(256), text: z.string().max(SAVED_TEXT_MAX).nullable() }), output: z.void(), owner: 'main' },
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// UX wave U6b-5b end

export const commands = {
  'layout.get':          { input: z.strictObject({ key: LayoutKeySchema }), output: z.strictObject({ value: z.unknown().nullable() }), owner: 'main' },
  'layout.set':          { input: z.strictObject({ key: LayoutKeySchema, value: z.unknown() }), output: z.void(), owner: 'main' },
  // Several keys in one write of the file, so an interrupted write leaves all of them as they were (null: the key goes).
  'layout.commit':       { input: z.strictObject({ entries: z.array(z.strictObject({ key: LayoutKeySchema, value: z.unknown().nullable() })) }), output: z.void(), owner: 'main' },
  'layout.list':         { input: z.void(), output: z.strictObject({ keys: z.array(z.string()) }), owner: 'main' },
  'layout.openExternal': { input: z.strictObject({ url: z.string().url() }), output: z.void(), owner: 'main' },   // openExternalUrl (src/main/open-external.ts): http, https, mailto only
  // The actions the page has a handler for (the whole set, replace): the application menu enables exactly these, so an
  // action whose child has not landed renders disabled in the menu as it does in the page (src/main/menu.ts).
  'layout.setEnabledActions': { input: z.strictObject({ actions: z.array(ActionIdSchema) }), output: z.void(), owner: 'main' },
  ...c7Commands, // C7
  ...c11Commands, // C11
  ...c12Commands, // C12
  ...e5Commands, // E5
  ...p3gCommands, // P3-G
  ...p4b2Commands, // P4-B2 K6
  ...u6eCommands, // UX wave U6e: Open File…
  ...u6b2Commands, // UX wave U6b-2
  ...b7Commands, // the Task Board's B7: a sealed frame
  ...u5Commands, // the mod client repair's U5: a code frame
  ...u6b4aCommands, // UX wave U6b-4a: Open in
  ...u6b5bCommands, // UX wave U6b-5b: zoom
} as const satisfies Record<`layout.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'layout.action': z.strictObject({ action: ActionIdSchema, arg: z.number().int().nullable() }),   // an application-menu click or accelerator; the renderer runs the action
  'layout.quitWait': QuitWaitSchema, // C12: the report main waits on to quit, or null
  // Edit ▸ Select All, the menu's own item (src/main/menu.ts; sitting finding, 2026-09-30): main has run the editor
  // command in the focused page, and the terminal holding focus, if any, selects its buffer, which that command misses
  'layout.selectAll': z.strictObject({}),
  // E5 start: main asks every window to save its dirty file tabs (the quit question's Save all)
  'layout.saveAll': z.strictObject({ requestId: z.string() }),
  // E5 end
  'layout.edit': MenuEditSchema, // P4-B2 K6: Edit ▸ Undo or Redo, to the focused app page alone
  'layout.frameFailed': z.strictObject({ token: FrameTokenSchema }), // UX wave U6b-2: a read for this live token failed, at any point of a response; to its page alone
  'layout.zoomChanged': z.strictObject({ factor: z.number() }), // UX wave U6b-5b: the window's zoom changed, to every app page
} as const satisfies Record<`layout.${string}`, z.ZodType>;
