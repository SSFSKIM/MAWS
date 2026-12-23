// A session's space as `layout.json` holds it (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 7), and
// what the build before spaces is given to read. Three kinds of key, none of which that build reads or writes:
//   `space.<session address>` and `space.@home`   one space whole: both places, their tabs in order, the tools' params;
//   `spaces`                                      which space is shown, the ones shown before it, the tabs shown in every space;
//   `spaces.projected`                            what this build last wrote for the older one, so that at the return a tab
//                                                 the person opened there can be told from this build's own tabs coming back.
// All of a change goes out in one write of the file (`layout.commit`), so the three are always of one moment.
import * as z from 'zod';
import type { AppSessionId } from '../graph/ids';
import { AppSessionIdSchema } from '../graph/ids';
import {
  LowerGroupSchema, PanelTabRefSchema, storedMain, TabRefSchema, TabSetSchema, ToolTabSchema, NO_PROJECT, tabId,
  type ClosedTab, type LayoutMain, type LayoutRegions, type LowerGroup, type MainTabRef, type PanelTabRef, type PanelWidths, type PaneState, type StoredPanelTabRef, type TabRef, type TabSet,
} from '../ipc/schema/layout';

/** The space shown when no session is. */
export const HOME = '@home';
export type SpaceKey = AppSessionId | typeof HOME;
export const spaceKeyOf = (session: AppSessionId | null): SpaceKey => session ?? HOME;
export const sessionOfSpace = (key: SpaceKey): AppSessionId | null => (key === HOME ? null : (key as AppSessionId));

export const CLOSED_MAX = 10;
export const RECENT_MAX = 64;
/** How many sessions, the last shown first, count as open beside what the shown space holds (Binding 9). */
export const OPEN_RECENT = 8;

/** One space, whole: what `space.<key>` holds. */
export interface StoredSpace {
  version: 1;
  main: TabSet;
  side: { tabs: PanelTabRef[]; activeTabId: string | null; stack?: string[]; lower?: LowerGroup };
  panel: LayoutRegions['panel'];
  widths: PanelWidths;
  params: Record<string, unknown>;
  closed: ClosedTab[];
}

const SpaceTabSchema = z.discriminatedUnion('kind', [...TabRefSchema.options, ToolTabSchema]);
const SideTabSchema = PanelTabRefSchema.extend({ tab: TabRefSchema.optional() });
const PaneSchema = z.strictObject({ tabs: z.array(SpaceTabSchema), activeTabId: z.string() });
const ClosedSchema = z.strictObject({ tab: SpaceTabSchema, place: z.enum(['main', 'side']), pane: z.union([z.literal(0), z.literal(1)]), index: z.number().int().nullable(), params: z.unknown().optional() });
const PanelSchema = z.strictObject({ width: z.number().int(), collapsed: z.boolean(), maximized: z.boolean(), floating: z.boolean() });
const WidthsSchema = z.strictObject({ version: z.literal(1), wide: z.number().int().nullable(), narrow: z.number().int().nullable() });
const ParamsSchema = z.record(z.string(), z.unknown());

const KINDS: ReadonlySet<unknown> = new Set(SpaceTabSchema.options.map((option) => option.shape.kind.value));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const knownTab = (tab: unknown) => !isRecord(tab) || KINDS.has(tab.kind);

// A tab of a kind a later build added is dropped; everything beside it reads.
function dropLaterKinds(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.main) || !isRecord(value.side)) return value;
  const { main, side } = value;
  const panes = Array.isArray(main.panes)
    ? main.panes.map((pane: unknown) => (isRecord(pane) && Array.isArray(pane.tabs) ? { ...pane, tabs: pane.tabs.filter(knownTab) } : pane))
    : main.panes;
  const tabs = Array.isArray(side.tabs) ? side.tabs.filter((ref: unknown) => !isRecord(ref) || ref.tab === undefined || knownTab(ref.tab)) : side.tabs;
  const closed = Array.isArray(value.closed) ? value.closed.filter((entry: unknown) => !isRecord(entry) || knownTab(entry.tab)) : value.closed;
  return { ...value, main: { ...main, panes }, side: { ...side, tabs }, closed };
}

export const StoredSpaceSchema: z.ZodType<StoredSpace> = z.preprocess(dropLaterKinds, z.strictObject({
  version: z.literal(1),
  main: TabSetSchema.extend({ panes: z.union([z.tuple([PaneSchema]), z.tuple([PaneSchema, PaneSchema])]) }),
  side: z.strictObject({ tabs: z.array(SideTabSchema), activeTabId: z.string().nullable(), stack: z.array(z.string()).max(2).optional(), lower: LowerGroupSchema.optional() }),
  panel: PanelSchema,
  widths: WidthsSchema,
  params: ParamsSchema,
  closed: z.array(ClosedSchema).max(CLOSED_MAX),
})) as unknown as z.ZodType<StoredSpace>;

export const SpacesSchema = z.strictObject({
  version: z.literal(1),
  shown: AppSessionIdSchema.nullable(),
  recent: z.array(AppSessionIdSchema).max(RECENT_MAX), // the last shown first
  pins: z.strictObject({ main: z.array(PanelTabRefSchema), side: z.array(PanelTabRefSchema) }), // the tools shown in every session, and where
  params: ParamsSchema, // the pins' tools'
});
export type StoredSpaces = z.infer<typeof SpacesSchema>;

export const ProjectedSchema = z.strictObject({
  version: z.literal(1),
  main: z.strictObject({
    tabs: z.array(z.string()), front: z.string(),
    files: z.record(z.string(), AppSessionIdSchema.nullable()).optional(), // the session each file tab is of, which its id does not say; absent: not compared
  }),
  side: z.record(z.string(), z.record(z.string(), z.unknown())), // each list's tabs by id, with the params written for them (null: none)
});
export type Projected = z.infer<typeof ProjectedSchema>;
const PINS = '@pins';

// ---- a tab's two forms ----------------------------------------------------------------------------------------------------
// One tab, one id: a tool's is its instance's, any other's is `tabId` of what it shows. Total both ways, nothing lost.

export const toSide = (tab: TabRef): PanelTabRef =>
  tab.kind === 'tool' ? { id: tab.id, toolId: tab.toolId, pinned: tab.pinned } : { id: tab.id, toolId: 'tab', pinned: false, tab };
export const toMain = (ref: PanelTabRef): TabRef =>
  ref.tab ?? { id: ref.id, kind: 'tool', toolId: ref.toolId, pinned: ref.pinned };

// ---- what the older build reads ---------------------------------------------------------------------------------------------

/** A space as the projection reads it. */
export interface ProjectedSpace { main: TabSet; side: readonly PanelTabRef[] }

const sessionTab = (appSessionId: AppSessionId): MainTabRef => ({ kind: 'session', appSessionId, id: tabId({ kind: 'session', appSessionId }), pinned: false });

/**
 * `main.tabs` for the shown space: its main tabs, then what of the older build's main kinds stands in its right sidebar,
 * then a tab for each of the sessions shown last. It is also what main counts as open (`open-session-tabs.ts`), so the
 * sessions in it are the shown space's and at most `OPEN_RECENT` others.
 */
export function projectMain(shown: ProjectedSpace, recent: readonly AppSessionId[]): LayoutMain {
  const base = storedMain(shown.main);
  const set = base.sets[NO_PROJECT]!;
  const held = new Set(set.panes.flatMap((pane) => pane.tabs.map((tab) => tab.id)));
  const beside = [...shown.side.flatMap((ref) => (ref.tab === undefined ? [] : [ref.tab])), ...recent.slice(0, OPEN_RECENT).map(sessionTab)]
    .filter((tab) => !held.has(tab.id) && held.add(tab.id));
  if (beside.length === 0) return base;
  const [first, ...rest] = set.panes;
  const tabs = [...first.tabs, ...beside];
  const panes = [{ tabs, activeTabId: first.tabs.length === 0 ? tabs[0].id : first.activeTabId }, ...rest] as typeof set.panes;
  return { ...base, sets: { [NO_PROJECT]: { ...set, panes } } };
}

/** A space's list as the older build keeps it: its tools, those standing in the main area among them. */
export const projectSide = (space: ProjectedSpace): StoredPanelTabRef[] => [
  ...space.side.flatMap(({ tab, ...ref }) => (tab === undefined && !ref.pinned ? [ref] : [])),
  ...space.main.panes.flatMap((pane) => pane.tabs.flatMap((tab) => (tab.kind === 'tool' && !tab.pinned ? [{ id: tab.id, toolId: tab.toolId, pinned: false }] : []))),
];

const frontOfMain = (main: LayoutMain): string => {
  const set = main.sets[main.current];
  return set?.panes[set.focusedPane]?.activeTabId ?? '';
};
const tabsOfMain = (main: LayoutMain): MainTabRef[] => Object.values(main.sets).flatMap((set) => set?.panes.flatMap((pane) => pane.tabs) ?? []);

/** What `spaces.projected` remembers of the older build's keys, as this build writes them. */
export function projectedOf(main: LayoutMain, lists: ReadonlyMap<string, readonly StoredPanelTabRef[]>, pins: readonly StoredPanelTabRef[], params: Readonly<Record<string, unknown>>): Projected {
  const entry = (refs: readonly StoredPanelTabRef[]) => Object.fromEntries(refs.map((ref) => [ref.id, params[ref.id] ?? null]));
  return {
    version: 1,
    main: { tabs: tabsOfMain(main).map((tab) => tab.id), front: frontOfMain(main), files: Object.fromEntries(tabsOfMain(main).flatMap((tab) => (tab.kind === 'file' ? [[tab.id, tab.appSessionId]] : []))) },
    side: { ...Object.fromEntries([...lists].flatMap(([key, refs]) => (refs.length === 0 ? [] : [[key, entry(refs)]]))), ...(pins.length > 0 && { [PINS]: entry(pins) }) },
  };
}

/** What the person did in the older build since `projected` was written: nothing when its keys are this build's own. */
export interface OlderChanges {
  main: MainTabRef[]; // main tabs opened there, in strip order; a file opened again from another session, whose it is now, among them
  front: MainTabRef | null; // the tab in front there, when that changed, or whose it is did
  side: Map<string, { ref: StoredPanelTabRef; params: unknown }[]>; // side tabs opened there, by list
  params: Map<string, unknown>; // tabs of this build's whose tool was taken elsewhere there (another file shown in a preview tab)
}

const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!isRecord(a) || !isRecord(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => equal(value, b[i]));
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && equal(a[key], b[key]));
};
// The older build's repairs take fields away and never set one, so what only lost fields is not the person's act.
const onlyLess = (now: unknown, was: unknown): boolean =>
  now === undefined || now === null || (isRecord(now) && isRecord(was) && Object.entries(now).every(([key, value]) => key in was && equal(value, was[key])));

export function olderChanges(projected: Projected, main: LayoutMain, lists: ReadonlyMap<string, readonly StoredPanelTabRef[]>, params: Readonly<Record<string, unknown>>): OlderChanges {
  const wrote = new Set(projected.main.tabs);
  const everywhere = new Map(Object.values(projected.side).flatMap((list) => Object.entries(list)));
  const changed = new Map<string, unknown>();
  const side = new Map<string, { ref: StoredPanelTabRef; params: unknown }[]>();
  for (const [key, refs] of lists) {
    const came = refs.filter((ref) => !everywhere.has(ref.id)).map((ref) => ({ ref, params: params[ref.id] }));
    if (came.length > 0) side.set(key, came);
    for (const ref of refs) {
      const now = params[ref.id];
      if (everywhere.has(ref.id) && !onlyLess(now, everywhere.get(ref.id))) changed.set(ref.id, now);
    }
  }
  const tabs = tabsOfMain(main);
  const { files = {} } = projected.main;
  const opened = tabs.filter((tab) => !wrote.has(tab.id) || (tab.kind === 'file' && tab.id in files && files[tab.id] !== tab.appSessionId));
  const front = tabs.find((tab) => tab.id === frontOfMain(main)) ?? null;
  return {
    main: opened,
    front: front !== null && (front.id !== projected.main.front || opened.includes(front)) ? front : null,
    side,
    params: changed,
  };
}
export type { PaneState };
