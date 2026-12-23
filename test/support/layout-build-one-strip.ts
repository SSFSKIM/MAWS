// The build before session tabs, over the same `layout.json` (docs/doperpowers/specs/2026-12-22-session-tabs-design.md,
// Binding 7): the reader and writer it has at `32a709ff89`, copied small and never imported from today's modules, since a
// parse with today's schemas says nothing of that build. Transcribed from `src/shared/ipc/schema/layout.ts` (version 3 of
// `main.tabs`, the panel keys), `stores/layout-model.ts` (`repairMain`, `repairFileTabs`, `openIn`),
// `panel/surface-model.ts` (`rememberSurfaceContext`) and `stores/layout.ts` (which keys `hydrate` reads and writes back,
// `storedValue`, `persistedKeys`) at that commit. Left out: the lifts from before version 3,
// which this build never writes, and what neither reads nor writes a tab. The branded ids are plain strings here.
// Delete this file with its tests when that build is no longer one to go back to (the owner's word).
import * as z from 'zod';

const Id = z.string().min(1);
const Machine = z.string().min(1);
const line = z.number().int().nullable();
const tab = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) => z.strictObject({ id: z.string(), kind: z.literal(kind), pinned: z.boolean(), ...shape });
const Tab = z.union([
  tab('session', { appSessionId: Id, title: z.string().optional() }), tab('agent', { appSessionId: Id, agentId: z.string() }),
  tab('file', { path: z.string(), line, appSessionId: Id.nullable(), machine: Machine }), tab('diff', { appSessionId: Id, ref: z.string() }), tab('diagnostics', {}),
  tab('artifact', { artifactId: z.string(), machine: Machine }), tab('browser', { appSessionId: Id, browserTabId: z.string() }), tab('channel', { project: Id }),
]);
const KINDS = ['session', 'agent', 'file', 'diff', 'diagnostics', 'artifact', 'browser', 'channel'];
const Pane = z.strictObject({ tabs: z.array(Tab), activeTabId: z.string() });
const Set_ = z.strictObject({
  panes: z.union([z.tuple([Pane]), z.tuple([Pane, Pane])]), focusedPane: z.union([z.literal(0), z.literal(1)]), splitRatio: z.number(),
  floating: z.strictObject({ sessionTabId: z.string(), foldedPanel: z.literal(true).optional() }).optional(),
});
const Main = z.strictObject({ version: z.literal(3), current: z.string(), sets: z.record(z.string(), Set_), closedTabs: z.array(Tab).max(10) });
const Ref = z.strictObject({ id: z.string(), toolId: z.string(), pinned: z.boolean() });
const Pins = z.array(Ref);
const List = z.strictObject({ tabs: z.array(Ref), activeTabId: z.string().nullable() });
const Params = z.strictObject({ version: z.literal(1), params: z.record(z.string(), z.unknown()) });
const NoSession = z.strictObject({ version: z.literal(1), activeTabId: z.string().nullable() });
const Lower = z.strictObject({ tabs: z.array(z.string()).min(1), share: z.number().min(0.2).max(0.8) });
const Groups = z.strictObject({ version: z.literal(1), lower: z.record(z.string(), Lower) });
const Widths = z.strictObject({ version: z.literal(1), wide: z.number().int().nullable(), narrow: z.number().int().nullable() });
const Surfaces = z.strictObject({ version: z.literal(2), stacks: z.record(z.string(), z.array(z.string()).max(2)), pinnedTools: z.array(z.string()), contexts: z.record(z.string(), Id) });
const Regions = z.strictObject({
  version: z.literal(5),
  sidebar: z.strictObject({ width: z.number().int(), collapsed: z.boolean(), sort: z.enum(['priority', 'recency']), expandedProjects: z.array(z.string().min(1)) }),
  panel: z.strictObject({ width: z.number().int(), collapsed: z.boolean(), maximized: z.boolean(), floating: z.boolean() }),
  overview: z.strictObject({ x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() }).nullable(),
  floatingCard: z.record(z.string(), z.strictObject({ w: z.number().int(), h: z.number().int() })),
});

export type OlderTab = z.infer<typeof Tab>;
export type OlderRef = z.infer<typeof Ref>;
type OlderSet = z.infer<typeof Set_>;
type File = Record<string, unknown>;

const PANEL_KEY = /^panel\.([^.]+)$/;
const EMPTY: OlderSet = { panes: [{ tabs: [], activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 };
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const holdsFile = (params: unknown): params is { file: string; preview?: unknown } => isRecord(params) && typeof params.file === 'string' && params.file !== '';
const omit = (params: Record<string, unknown>, keys: string[]) => Object.fromEntries(Object.entries(params).filter(([key]) => !keys.includes(key)));

/** A launch of that build over `file`: what it holds, what the person does in it, and the file it leaves. */
export function olderLaunch(file: File, known: (session: string) => boolean = () => true) {
  const layout = clone(file);
  const rejected: string[] = []; // keys it read and could not parse: it takes its default for them, and writes over them
  const read = <T,>(key: string, schema: z.ZodType<T>, fallback: T): T => {
    if (layout[key] === undefined || layout[key] === null) return fallback;
    const parsed = schema.safeParse(layout[key]);
    if (!parsed.success) rejected.push(key);
    return parsed.success ? parsed.data : fallback;
  };
  for (const key of ['regions', 'panelTools.activeNoSession', 'panelTools.groups', 'panelTools.widths'] as const) {
    read<unknown>(key, { regions: Regions, 'panelTools.activeNoSession': NoSession, 'panelTools.groups': Groups, 'panelTools.widths': Widths }[key], null);
  }

  // `dropUnknownTabs`, over the one set this build is given; then `stripOf` and `repairMain`
  const raw = layout['main.tabs'];
  let dropped = 0;
  if (isRecord(raw) && isRecord(raw.sets)) {
    for (const set of Object.values(raw.sets) as OlderSet[]) for (const pane of set.panes) {
      const tabs = pane.tabs.filter((entry) => KINDS.includes(entry.kind));
      dropped += pane.tabs.length - tabs.length;
      pane.tabs = tabs;
    }
  }
  const stored = read('main.tabs', Main, { version: 3, current: 'none', sets: { none: EMPTY }, closedTabs: [] });
  const keeps = (entry: OlderTab) => (entry.kind !== 'session' && entry.kind !== 'agent') || known(entry.appSessionId);
  const seen = new Set<string>();
  const set = stored.sets[stored.current] ?? EMPTY;
  const panes = set.panes.map((pane) => {
    const tabs = pane.tabs.filter((entry) => keeps(entry) && !seen.has(entry.id) && seen.add(entry.id));
    const sorted = [...tabs.filter((entry) => entry.pinned), ...tabs.filter((entry) => !entry.pinned)];
    return { tabs: sorted, activeTabId: sorted.some((entry) => entry.id === pane.activeTabId) ? pane.activeTabId : (sorted[0]?.id ?? '') };
  }).filter((pane) => pane.tabs.length > 0);
  let main: OlderSet = panes.length === 0 ? EMPTY : { ...set, panes: panes as OlderSet['panes'], focusedPane: panes.length === 2 ? set.focusedPane : 0 };

  let pins = read('panel.pinned', Pins, []);
  const lists = new Map<string, z.infer<typeof List>>();
  for (const key of Object.keys(layout)) {
    const session = key === 'panel.pinned' ? undefined : PANEL_KEY.exec(key)?.[1];
    const list = session === undefined || !known(session) ? null : read<z.infer<typeof List> | null>(key, List.nullable(), null);
    if (list !== null) lists.set(session!, list);
  }

  // `repairFileTabs`: a pinned file loses its file; a side file a main tab shows is dropped; one preview per list; the tree first
  let params = clone(read('panelTools.params', Params, { version: 1, params: {} }).params);
  const repaired = new Set<string>();
  for (const ref of pins) if (holdsFile(params[ref.id])) params[ref.id] = omit(params[ref.id] as Record<string, unknown>, ['file', 'line', 'preview']);
  const mainIds = () => main.panes.flatMap((pane) => pane.tabs.map((entry) => entry.id));
  for (const [session, list] of lists) {
    const shown = new Set(mainIds());
    const fileOf = (ref: OlderRef) => (holdsFile(params[ref.id]) ? (params[ref.id] as { file: string }).file : null);
    let tabs = list.tabs.filter((ref) => fileOf(ref) === null || !shown.has(`file:${session.split('/')[0]}:${fileOf(ref)}`));
    let preview = false;
    for (const ref of tabs) {
      const held = params[ref.id];
      if (!holdsFile(held) || held.preview !== true) continue;
      if (preview) params[ref.id] = omit(held as Record<string, unknown>, ['preview']);
      preview = true;
    }
    for (const toolId of new Set(tabs.filter((ref) => fileOf(ref) !== null).map((ref) => ref.toolId))) {
      const first = tabs.findIndex((ref) => ref.toolId === toolId && fileOf(ref) !== null);
      const tree = tabs.findIndex((ref) => ref.toolId === toolId && fileOf(ref) === null);
      if (tree > first) tabs = [...tabs.slice(0, first), tabs[tree], ...tabs.slice(first, tree), ...tabs.slice(tree + 1)];
    }
    if (same(tabs, list.tabs)) continue;
    lists.set(session, { ...list, tabs });
    repaired.add(session);
  }
  const live = () => new Set([...pins, ...[...lists.values()].flatMap((list) => list.tabs)].map((ref) => ref.id));
  params = Object.fromEntries(Object.entries(params).filter(([id]) => live().has(id)));

  // The writer: a key at a time, `main.tabs`, the lists and the params in the order they changed (its log), and the
  // surfaces after the change of the strip that changed them.
  const writes: { key: string; value: unknown }[] = [];
  const write = (key: string, value: unknown) => void writes.push({ key, value: clone(value) });
  const mainValue = () => ({ version: 3, current: 'none', sets: { none: main }, closedTabs: stored.closedTabs });
  if (dropped > 0 || rejected.includes('main.tabs')) write('main.tabs', mainValue());
  for (const session of repaired) write(`panel.${session}`, lists.get(session));
  if (repaired.size > 0) write('panelTools.params', { version: 1, params });

  // `rememberSurfaceContext`: the session of the tab in front, kept while the tab in front is of none
  let surfaces = read<z.infer<typeof Surfaces>>('panelTools.surfaces', Surfaces, { version: 2, stacks: {}, pinnedTools: [], contexts: {} });
  const remember = () => {
    const pane = main.panes[main.focusedPane]!;
    const inFront = pane.tabs.find((entry) => entry.id === pane.activeTabId);
    const session = inFront !== undefined && 'appSessionId' in inFront ? inFront.appSessionId : null;
    if (session === null || !known(session) || surfaces.contexts.none === session) return;
    surfaces = { ...surfaces, contexts: { ...surfaces.contexts, none: session } };
    write('panelTools.surfaces', surfaces);
  };
  remember();

  const inPane = (change: (pane: OlderSet['panes'][0]) => OlderSet['panes'][0]) => {
    const next = [...main.panes] as OlderSet['panes'];
    next[main.focusedPane] = change(next[main.focusedPane]!);
    main = { ...main, panes: next };
    write('main.tabs', mainValue());
    remember();
  };
  return {
    rejected,
    dropped,
    tabs: () => main.panes.flatMap((pane) => pane.tabs),
    front: () => main.panes[main.focusedPane]!.activeTabId,
    list: (session: string) => lists.get(session)?.tabs ?? [],
    pins: () => pins,
    params: () => params,
    /** A main tab opened after the one in front, and in front; one that is open already is in front where it stands, a file with the line and the session of this open. */
    openMain(entry: OlderTab) {
      const open = main.panes.findIndex((one) => one.tabs.some((tab) => tab.id === entry.id));
      if (open !== -1) main = { ...main, focusedPane: open as 0 | 1 };
      inPane((pane) => {
        if (open !== -1) return { tabs: pane.tabs.map((one) => (one.id === entry.id && one.kind === 'file' && entry.kind === 'file' ? { ...one, line: entry.line, appSessionId: entry.appSessionId } : one)), activeTabId: entry.id };
        const at = pane.tabs.findIndex((one) => one.id === pane.activeTabId) + 1;
        return { tabs: [...pane.tabs.slice(0, at), entry, ...pane.tabs.slice(at)], activeTabId: entry.id };
      });
    },
    show(id: string) {
      const pane = main.panes.findIndex((one) => one.tabs.some((entry) => entry.id === id));
      main = { ...main, focusedPane: pane as 0 | 1 };
      inPane((now) => ({ ...now, activeTabId: id }));
    },
    closeMain: (id: string) => inPane((pane) => {
      const tabs = pane.tabs.filter((entry) => entry.id !== id);
      return { tabs, activeTabId: pane.activeTabId === id ? (tabs[0]?.id ?? '') : pane.activeTabId };
    }),
    setParams(id: string, value: unknown) {
      params = { ...Object.fromEntries(Object.entries(params).filter(([one]) => live().has(one))), [id]: value };
      write('panelTools.params', { version: 1, params });
    },
    openSide(session: string, ref: OlderRef, value?: unknown) {
      if (value !== undefined) this.setParams(ref.id, value);
      const list = lists.get(session) ?? { tabs: [], activeTabId: null };
      lists.set(session, { tabs: [...list.tabs, ref], activeTabId: ref.id });
      write(`panel.${session}`, lists.get(session));
    },
    closeSide(session: string, id: string) {
      const list = lists.get(session)!;
      lists.set(session, { tabs: list.tabs.filter((ref) => ref.id !== id), activeTabId: null });
      write(`panel.${session}`, lists.get(session));
    },
    pin(session: string, id: string) {
      const list = lists.get(session)!;
      pins = [...pins, { ...list.tabs.find((ref) => ref.id === id)!, pinned: true }];
      lists.set(session, { ...list, tabs: list.tabs.filter((ref) => ref.id !== id) });
      write('panel.pinned', pins);
      write(`panel.${session}`, lists.get(session));
    },
    /** `layout.json` after its first `n` writes (all of them by default); a key it never writes is as it was. */
    leaves: (n = writes.length): File => clone({ ...file, ...Object.fromEntries(writes.slice(0, n).map(({ key, value }) => [key, value])) }),
    writes: () => writes.map(({ key }) => key),
  };
}
