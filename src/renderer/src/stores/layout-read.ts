// Reading `layout.json` at the start (C5's hydration; session tabs, Binding 7 and 8). Three cases. A layout this build
// wrote: its spaces are read from their own keys, and what the person opened in the older build since is joined to them. A
// layout of the build before spaces: its one strip and its side columns are read as that build reads them, with its
// repairs, and divided among the sessions (`firstStart`). No layout: the defaults. What differs from the file is written
// back. Every read is asked until main answers it: a state made of less than the file holds, once written, would take the
// place of what was not read. Until then nothing is written, and what the person does is kept and applied to what was read
// (the store's `early`).
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import {
  CARDS_OPEN_DEFAULT, CardsOpenSchema, LAYOUT_DEFAULTS, NO_PROJECT, OpenProjectSchema, pageAtStart, PANEL_GROUPS_DEFAULT, PanelActiveNoSessionSchema, PanelGroupsSchema,
  PanelParamsSchema, PanelPinnedSchema, PanelSessionStateSchema, PanelWidthsSchema, StoredDestinationSchema, storedMain, storedMainSchema, storedPanelSurfacesSchema, storedRegionsSchema, stripOf,
  type CardId, type Destination, type LayoutKey, type LayoutMain, type LayoutMainV1, type LayoutRegions, type PanelSessionState, type PanelSurfaces, type Strip,
} from '@shared/ipc/schema/layout';
import { olderChanges, ProjectedSchema, SpacesSchema, StoredSpaceSchema, type SpaceKey } from '@shared/layout/spaces';
import { addressOf, isAddress } from '@shared/machine/address';
import * as z from 'zod';
import * as model from './layout-model';
import { sideGroups } from '../panel/surface-model';
import { liveGroups, repairedScopes, sameJson } from './side-scopes';
import { reconcileFold, sessionOfSpace, withScopes, type Held } from './spaces';
import { BLANK, firstStart, fromStored, joinOlder, spaceOfStoreKey, spaceStoreKey } from './spaces-stored';
import { commitLayout, storedLayout } from './layout-persist';
import type { LayoutState, TitleOf } from './layout';

export interface ReadOptions {
  settle?: () => void;
  /**
   * Which of these sessions, none of them known, are gone. A list leaves out a session that is archived, whose space is
   * kept, so nothing of a session goes because no list names it. Without it, one that is not known is gone.
   */
  gone?: (sessions: AppSessionId[]) => Promise<ReadonlySet<AppSessionId>>;
  rekeyOf?: model.RekeyOf;
  titleOf?: TitleOf;
  multiInstance?: (toolId: string) => boolean | undefined;
}

export interface LayoutRead {
  held: Held;
  whole: boolean; // no value that holds tabs was one this build cannot read, so `held` has every tab the file has
  cardsOpen: CardId[];
  destination: Destination | null;
  /** Writes what the hydrated state holds and the file does not. `left` is told of what the file does not hold after it. */
  write(state: LayoutState, left: (unstored: Unstored) => void): void;
}

/** Keys whose value in the file is not this state's though nothing changed: they go out with the next change. */
export interface Unstored { keys: readonly LayoutKey[] }

export const READ_AGAIN_MS = 1000;
// The keys whose values hold tabs.
const HOLDS_TABS = /^(?:main\.tabs|spaces|space\..+|panel\..+)$/;
const PANEL_KEY = /^panel\.([^.]+)$/;
const NO_SURFACES: PanelSurfaces = { version: 2, stacks: {}, pinnedTools: [], contexts: {} };
// Build F's automatic width, which `regions.panel.width` holds while the width in use is automatic.
const F_AUTOMATIC_WIDTH = LAYOUT_DEFAULTS.regions.panel.width;

// A fold a stored value holds in any of its sets (P4-B3x): `stripOf` keeps only the float of the set that was showing.
function storedFold(stored: LayoutMain | LayoutMainV1): { sessionTabId: string } | null {
  if (stored.version === 1) return null;
  for (const set of Object.values(stored.sets)) if (set?.floating?.foldedPanel) return { sessionTabId: set.floating.sessionTabId };
  return null;
}

// Every session a stored value names in a tab.
const namedIn = (value: unknown): string[] =>
  value === null || typeof value !== 'object' ? [] : Object.entries(value).flatMap(([key, inner]) => (key === 'appSessionId' && typeof inner === 'string' ? [inner] : namedIn(inner)));

// What main answers, asked again until it does.
async function answered<T>(what: string, ask: () => Promise<{ ok: true; value: T } | { ok: false; error: unknown }>): Promise<T> {
  for (let asked = 0; ; asked++) {
    const result = await ask().catch((error: unknown) => ({ ok: false as const, error }));
    if (result.ok) return result.value;
    if (asked === 0) console.error(`[layout] ${what} failed; asked again until it is answered`, result.error);
    await new Promise((resolve) => setTimeout(resolve, READ_AGAIN_MS));
  }
}

// The home space's selection of a stored pin, or none.
const heldSelection = (pins: readonly { id: string }[], id: string | null) => (id !== null && pins.some((pin) => pin.id === id) ? id : null);

export async function readLayout(client: MawsBridge, knows: (appSessionId: AppSessionId) => boolean, opts: ReadOptions & { rekey: (r: LayoutRegions) => LayoutRegions }): Promise<LayoutRead> {
  const readAs = new Map<LayoutKey, unknown>(); // each key read as a valid value, as layout.json holds it
  const unread = new Map<LayoutKey, unknown>(); // keys that hold a value this build cannot read (a later build's), with what it took instead
  const read = async <T>(key: LayoutKey, schema: z.ZodType<T>, fallback: T): Promise<T> => {
    const { value } = await answered(`layout.get ${key}`, () => client.invoke('layout.get', { key }));
    if (value === null) return fallback;
    const parsed = schema.safeParse(value);
    if (parsed.success) {
      readAs.set(key, value);
      return parsed.data;
    }
    console.warn(`[layout] ${key} is not a valid value; using the default`);
    if (key !== 'spaces.projected') unread.set(key, fallback);
    return fallback;
  };
  const listed = await answered('layout.list', () => client.invoke('layout.list', undefined));
  // P4-B3's keys are read only when layout.json holds them (as a session's panel key is), so a layout without them
  // costs no read.
  const keys = new Set<string>(listed.keys);
  const readHeld = <T>(key: LayoutKey, schema: z.ZodType<T>, fallback: T): Promise<T> => (keys.has(key) ? read(key, schema, fallback) : Promise.resolve(fallback));
  // P5 O6 M2 (OX2): a session's panel key is its address's; a bare one is from before O6, the local machine's, renamed
  // below once read. Every other key from before O6 reads lifted with the local machine (`storedMainSchema` and the rest).
  const local = client.localMachine;
  const panelKeys = listed.keys.flatMap((key) => {
    const match = PANEL_KEY.exec(key);
    if (!match || key === 'panel.pinned') return [];
    const stored = match[1] as AppSessionId;
    return [{ key: key as LayoutKey, id: isAddress(stored) ? stored : addressOf(local, stored), bare: !isAddress(stored) }];
  });
  // UX wave U8b (Interfaces §A): the three keys of the side column; a profile without `panelTools.groups` is read
  // for the first time by this build (below).
  const [storedGroups, storedWidths, storedCards, storedPage, storedProject] = await Promise.all([
    readHeld('panelTools.groups', PanelGroupsSchema, PANEL_GROUPS_DEFAULT),
    readHeld('panelTools.widths', PanelWidthsSchema.nullable(), null),
    readHeld('cards.open', CardsOpenSchema, { version: 1, open: [...CARDS_OPEN_DEFAULT] }),
    readHeld('destination', StoredDestinationSchema.nullable(), null), // UX wave U7b: read only where the file holds it
    readHeld('projects.open', OpenProjectSchema.nullable(), null),
  ]);
  const spaceKeys = listed.keys.flatMap((key) => { const space = spaceOfStoreKey(key); return space === null ? [] : [{ key: key as LayoutKey, space }]; });
  const [storedRegions, persistedMain, panelPinned, storedParams, storedNoSession, storedSurfaces, index, projected, panels, spaces] = await Promise.all([
    read('regions', storedRegionsSchema(local), LAYOUT_DEFAULTS.regions), // W5: a version-1 value is migrated
    read<LayoutMain | LayoutMainV1>('main.tabs', storedMainSchema(local), storedMain(LAYOUT_DEFAULTS.main)),
    read('panel.pinned', PanelPinnedSchema, LAYOUT_DEFAULTS.panelPinned),
    readHeld('panelTools.params', PanelParamsSchema, { version: 1, params: {} }),
    readHeld('panelTools.activeNoSession', PanelActiveNoSessionSchema, { version: 1, activeTabId: null }),
    readHeld('panelTools.surfaces', storedPanelSurfacesSchema(local), NO_SURFACES),
    readHeld('spaces', SpacesSchema.nullable(), null),
    readHeld('spaces.projected', ProjectedSchema.nullable(), null),
    Promise.all(panelKeys.map(({ key }) => read(key, PanelSessionStateSchema.nullable(), null))),
    // each parsed by itself, so one that cannot be read costs that space alone
    Promise.all(spaceKeys.map(async ({ key, space }): Promise<[SpaceKey, unknown]> => [space, await read(key, RAW, null)])),
  ]);
  opts.settle?.();
  // Which sessions the file names exist: the known ones, and those that answer for themselves.
  const named = new Set([
    ...panelKeys.map(({ id }) => id), ...spaceKeys.flatMap(({ space }) => sessionOfSpace(space) ?? []), ...Object.keys(storedSurfaces.stacks),
    ...namedIn(persistedMain), ...spaces.flatMap(([, value]) => namedIn(value)), ...(index === null ? [] : [index.shown ?? '', ...index.recent]),
  ].filter((id): id is AppSessionId => isAddress(id)));
  const unlisted = [...named].filter((id) => !knows(id));
  const gone = opts.gone === undefined || unlisted.length === 0 ? null : await opts.gone(unlisted);
  if (gone !== null) opts.settle?.(); // what was heard meanwhile
  const known = (id: AppSessionId) => knows(id) || (gone !== null && !gone.has(id));
  const persistedRegions = opts.rekey(storedRegions);
  const panelBySession = new Map<AppSessionId, PanelSessionState>();
  // Keys that go: a session's list under its id alone, from before O6, read once; and all that a session which is gone
  // left. A session no answer has been heard of is not gone (`known`), and a value that cannot be read stays.
  const spent: LayoutKey[] = [];
  panelKeys.forEach(({ key, id, bare }, i) => {
    const state = panels[i];
    if (!state) return;
    if (known(id)) panelBySession.set(id, state);
    if (bare || !known(id)) spent.push(key);
  });
  spaceKeys.forEach(({ key }, i) => {
    const [space, value] = spaces[i]!;
    const session = sessionOfSpace(space);
    if (session !== null && !known(session) && StoredSpaceSchema.safeParse(value).success) spent.push(key);
  });
  const ours = index !== null || spaces.length > 0;
  let held: Held;
  // The session the older build had in front last.
  const { contexts } = storedSurfaces;
  const showing = persistedMain.version === 1 ? NO_PROJECT : persistedMain.current;
  const remembered = Object.hasOwn(contexts, showing) ? contexts[showing] : null;
  if (ours) {
    const elsewhere = model.activeTab(stripOf(persistedMain).strip);
    const own = fromStored(index, new Map(spaces.filter(([, value]) => value !== null)), persistedRegions, storedSurfaces.pinnedTools, known, model.sessionOfTab(elsewhere), (key) => void unread.set(spaceStoreKey(key), null));
    const lists = new Map<string, PanelSessionState['tabs']>([...panelBySession].map(([id, list]) => [id, list.tabs]));
    held = projected === null || !readAs.has('main.tabs') || persistedMain.version === 1
      ? own
      : joinOlder(own, olderChanges(projected, persistedMain, new Map([...lists, ['@pins', panelPinned]]), storedParams.params), remembered, known);
  } else {
    held = older();
  }

  // What the build before spaces stored, read as it reads it (its repairs included), then divided among the sessions.
  function older(): Held {
    const { strip } = stripOf(persistedMain);
    // P4-B3x: a fold restored with its float stands; one stored beside an open panel is dropped, and one whose float the
    // reader dropped opens the panel it folded.
    const open = !persistedRegions.panel.collapsed;
    const fold = storedFold(persistedMain);
    const folded: Strip = fold === null || model.foldOf(strip) !== null ? strip : { ...strip, floating: { ...fold, foldedPanel: true } };
    const repaired = model.repairMain(open ? model.unfold(strip) : strip, known);
    const { main, panel } = reconcileFold(open ? repaired : folded, { main: repaired, panel: persistedRegions.panel });
    const base: Held = {
      ...BLANK, main, regions: { ...persistedRegions, panel }, panelPinned, panelActiveNoSession: heldSelection(panelPinned, storedNoSession.activeTabId), panelBySession,
      panelSurfaces: { ...storedSurfaces, stacks: Object.fromEntries(Object.entries(storedSurfaces.stacks).filter(([scope]) => !gone?.has(scope as AppSessionId))), contexts: {} }, panelGroups: { version: 1, lower: liveGroups(storedGroups.lower, panelBySession) },
      // F's one width is this build's wide width once; 380, F's automatic, is automatic here too (X-165).
      panelWidths: storedWidths ?? { version: 1, wide: persistedRegions.panel.width === F_AUTOMATIC_WIDTH ? null : persistedRegions.panel.width, narrow: null },
    };
    // UX wave U8b (Interfaces §A, "The first read"): once per profile, each session's tabs of a single-instance tool that
    // are not in view are dropped (the rule before it never removed a tool's tab).
    const pruned = !keys.has('panelTools.groups') && opts.multiInstance ? firstRead(base, opts.multiInstance) : base;
    // UX wave U6b-1 (Decision 17, sequence 8): the files beside the chat as that build holds them.
    const files = model.repairFileTabs({ main, panelPinned: pruned.panelPinned, panelBySession: pruned.panelBySession, panelParams: storedParams.params });
    const side = files.panelBySession === pruned.panelBySession ? pruned : scoped(pruned, { ...pruned, panelBySession: files.panelBySession });
    return firstStart(main, { ...side, panelParams: files.panelParams }, remembered, known);
  }

  // UX wave U7b ("At hydration"): the page to open, rules 3 to 5 (1 and 2, what the person did before the read, are the
  // store's). Rules 3 and 4 ask it of the stored value: a `main.tabs` that is absent or does not parse has no tab in front.
  const stored = pageAtStart({ rawMain: readAs.get('main.tabs'), canonical: stripOf(persistedMain).canonical && readAs.has('main.tabs'), stored: storedPage?.destination ?? null });
  const destination: Destination | null = stored?.kind === 'projects' && storedProject !== null ? { kind: 'projects', project: storedProject.project } : stored;
  return {
    held, whole: ![...unread.keys()].some((key) => HOLDS_TABS.test(key)), cardsOpen: storedCards.open, destination,
    write(state, left) {
      const values = storedLayout(state);
      // No default is written over a value this build cannot read, nor a space or the list of them: a later build's stays until the next change of it.
      const skip = new Set<LayoutKey>();
      for (const [key, taken] of unread) if (key.startsWith('space') || sameJson(values.get(key) ?? null, taken)) skip.add(key);
      const entries = [...values].flatMap(([key, value]) => (skip.has(key) || sameJson(value, readAs.get(key) ?? null) ? [] : [{ key, value }]));
      entries.push(...spent.filter((key) => !values.has(key)).map((key) => ({ key, value: null })));
      void commitLayout(client, entries).then((ok) => ok || left({ keys: entries.map(({ key }) => key) }));
    },
  };
}

const RAW = z.unknown();

const scoped = (before: Held, after: Held): Held => withScopes(after, repairedScopes(before, after));

function firstRead(base: Held, multiInstance: (toolId: string) => boolean | undefined): Held {
  const pruned = new Map(base.panelBySession);
  for (const [id, own] of base.panelBySession) {
    const groups = sideGroups(base, id);
    const shown = new Set([groups.upper.shown?.id, groups.lower?.shown?.id]);
    const tabs = own.tabs.filter((tab) => shown.has(tab.id) || multiInstance(tab.toolId) !== false);
    if (tabs.length < own.tabs.length) pruned.set(id, { ...own, tabs });
  }
  return scoped(base, { ...base, panelBySession: pruned });
}
