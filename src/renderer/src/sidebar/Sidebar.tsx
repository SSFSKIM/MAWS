// The sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"; §5.1): the search field and
// the destinations, a switch between its two views, and the view. Attention lists the sessions by whether they need the
// person (`AttentionList.tsx`), Projects by project with one open at a time (`ProjectRow.tsx`); how it was left persists
// (`view.ts`). Both read the one map of places every surface reads (`triage/places.ts`), so their counts agree, and the
// rows are arranged from it by `arrange.ts`.
//
// While the pointer or the keyboard is in the list it holds still, as it was drawn last (`hold.ts`): only what the person
// does moves a row under the pointer, and under the keyboard alone what comes to need them is added. A row acted on by key
// stays, focused and in its new state, until it is left; one that leaves its place hands the keyboard to its neighbour.
// One context menu serves every row, and the list is one roving tab stop (`tree.ts`).
//
// A search looks through every session whatever its place, and shows each project it finds open on its matches, in place
// of either view and without changing how they were left. A project removed from the sidebar (I5) is in no list of
// projects, and "Hidden projects…" at the end of Projects offers it back; one nobody added is listed as any, unless its
// folder is gone or a temporary one.
//
// The list renders for a change of what it lists or orders, never for a session that streams: it reads the records and
// digests as lists read them (stores/sessions.ts, `selectListRecords`), and each row reads its own session. What only the
// projects are ranked and counted by is read while they are drawn: the Attention view is arranged by the places alone,
// and a window left on it does nothing for the lines that forty terminals write.
import { ContextMenu, DropdownMenu } from 'radix-ui';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { Destination } from '@shared/ipc/schema/layout';
import { GearIcon, IconButton, SortIcon, useChordHint } from '../app/IconButton';
import { readable, useWhileShown } from '../app/shown';
import { openCustomize, openProjects, openPulls } from '../customize/open';
import { DESTINATION } from '../destination/copy';
import { PullIcon } from '../pulls/icons';
import { calmWaiting, waitingTone } from '../attention/derive';
import { ipc } from '../ipc/client';
import { NEW_CHAT, newChat, runAction, useActionEnabled, useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { openArtifacts } from '../main/artifacts'; // P3-G
import { PageRowMenu, pageRowPress } from '../pages/ways';
import { seenActivity } from '../sessions/activity';
import { openConversationSearch, openPalette } from '../palette/CommandPalette';
import { ResumeChooserHost } from '../resume/host'; // P2-D
import { openDialog } from '../sessions/dialogs';
import { useSpawnedHere } from '../sessions/spawned-here';
import { useAttention } from '../stores/attention';
import { pageOpen, useLayout, type LayoutState } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { machineName, selectOrgIndex } from '../stores/org-projects';
import { usePeople } from '../stores/people';
import { listTold } from '../sessions/told'; // RW10 G3
import { selectHiddenProjects, selectListDigests, selectListRecords, selectProjectOrder, selectRowRecords, useSessions } from '../stores/sessions';
import { FleetRow } from '../fleet-page/FleetRow';
import { NO_PROJECT_WORDS } from '../triage/copy';
import { countsOf, nextWake, placements, type PlacementKey } from '../triage/groups';
import { CHATS, type GroupKey, type Listing } from '../triage/places';
import { useSnoozeMenuFor } from '../triage/SnoozeMenu';
import { useFiling, useGroupNames, usePlaces, useStay } from '../triage/use-places';
import { NamedGlyph } from '../ui/glyph';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../ui/tip';
import { ArtifactsIcon, CustomizeIcon, NewChatIcon, ProjectsIcon } from '../ui/workspace-icons';
import { AddProject } from './AddProject';
import { attentionLists, foundRows, keepDrawn, keepSame, LIST_FIRST, LIST_MORE, projectLists, PROJECT_FIRST, type AttentionLists, type ProjectLists, type RowAt, type SidebarSort } from './arrange';
import { AttentionList, FOUR, type Tally } from './AttentionList';
import { SEARCH_IN_CONVERSATIONS, SIDEBAR } from './copy';
import { useDrafts } from './drafts';
import { foldTeam, useFleetView } from '../fleet-page/view';
import { filterProjectList, listedFacts, listedMatcher, projectList, sessionMatcher, type ProjectEntry, type ProjectKey } from './derive';
import { holdOrder, useHeldOrder, useHeldPlaces, useHeldSet } from './hold';
import { HubNotice } from './HubNotice'; // P5 O7 M2
import { OrgWarning } from './OrgWarning'; // board ticket 1331
import { SidebarInteractionContext } from './interaction';
import { menuTargetOf, SidebarMenuContent, type MenuTarget } from './menus';
import { ProjectFilter } from './ProjectFilter';
import { ProjectRow, type Rollup } from './ProjectRow';
import { Machines } from './Machines';
import { registerProjectRevealer } from './reveal';
import { SHOW_MORE, WordRow } from './RowList';
import { Search } from './Search';
import { SectionHeading } from './SectionHeading';
import { ARCHIVED, createTreeMarks, foldNodeId, listNodeId, memberNodeId, MORE_PROJECTS, moreNodeId, neighbourOf, projectNodeId, sessionNodeId, sessionOfNode, standsWhere, treeCommand, TreeContext, type TreeContextValue, type TreeNode } from './tree';
import { useUnreported } from './unreported';
import { useSidebarView, type AttentionFold, type ProjectFold } from './view';
import { ViewSwitch } from './ViewSwitch';

const attentionStore = readable(useAttention); // read while shown (`useWhileShown`), as the sessions store is
const sessionsStore = readable(useSessions);

export function Sidebar() {
  const sessionsLoaded = useWhileShown(sessionsStore, (s) => s.loaded);
  const attentionLoaded = useWhileShown(attentionStore, (s) => s.loaded);
  const loaded = sessionsLoaded && attentionLoaded;
  return (
    <div className="flex min-h-0 flex-1 flex-col text-fg" aria-busy={!loaded}>
      {loaded ? <SidebarBody /> : <SidebarSkeleton />}
      <Footer />
    </div>
  );
}

/** How many projects the Projects view lists before "Show more". One that needs the person, and the open one, always are. */
const PROJECTS_FIRST = 15;
const NO_ROLLUP: Rollup = { waiting: 0, working: 0, tone: 'warning' };
const NO_FOLDS: ReadonlySet<ProjectFold> = new Set();

/** The projects a view of them lists, with what each search result holds. */
interface ShownProject { entry: ProjectEntry; open: boolean; found?: readonly RowAt[] }

const rowNodes = (rows: readonly RowAt[], parent: string): TreeNode[] =>
  rows.map((row) => {
    const id = (session: AppSessionId) => (row.inTeam === undefined ? sessionNodeId(session) : memberNodeId(row.inTeam, session));
    const above = row.nestedUnder !== null ? id(row.nestedUnder) : row.inTeam !== undefined ? sessionNodeId(row.inTeam) : parent;
    return { id: id(row.id), kind: 'row', session: row.id, parent: above, ...(row.team !== undefined && { expanded: row.team.open }) };
  });

function attentionNodes(lists: AttentionLists, open: ReadonlySet<PlacementKey>): TreeNode[] {
  const list = (key: PlacementKey, parent: string | null): TreeNode[] => {
    const id = listNodeId(key);
    const head: TreeNode = { id, kind: 'head', expanded: open.has(key), parent };
    if (!open.has(key)) return [head];
    return [
      head,
      ...lists[key].groups.flatMap((group) => rowNodes(group.rows, id)),
      ...(lists[key].more > 0 ? [{ id: moreNodeId(key), kind: 'more', parent: id } as const] : []),
      ...(key === 'snoozed' && lists.quiet.any ? list('quiet', id) : []),
      ...(key === 'completed' ? [{ id: ARCHIVED, kind: 'more', parent: id } as const] : []),
    ];
  };
  return FOUR.flatMap((key) => list(key, null));
}

function projectNodes(id: string, lists: ProjectLists, folds: ReadonlySet<ProjectFold>): TreeNode[] {
  const fold = (key: ProjectFold, parent: string, inside: () => TreeNode[] = () => []): TreeNode[] => {
    const at = lists.folds[key];
    const node = foldNodeId(key);
    const head: TreeNode = { id: node, kind: 'head', expanded: folds.has(key), parent };
    if (!folds.has(key)) return [head];
    return [head, ...rowNodes(at.rows, node), ...(at.more > 0 ? [{ id: moreNodeId(key), kind: 'more', parent: node } as const] : []), ...inside()];
  };
  const { snoozed, quiet, completed } = lists.folds;
  return [
    ...rowNodes(lists.top, id),
    ...(lists.more > 0 ? [{ id: moreNodeId('top'), kind: 'more', parent: id } as const] : []),
    ...(snoozed.count + quiet.count > 0 ? fold('snoozed', id, () => (quiet.count > 0 ? fold('quiet', foldNodeId('snoozed')) : [])) : []),
    ...(completed.count > 0 ? fold('completed', id) : []),
  ];
}

// What the projects are read from, and what comes of it, while the Attention view is drawn instead
const NONE: ReadonlyMap<AppSessionId, never> = new Map<AppSessionId, never>();
const NO_ENTRIES: ProjectEntry[] = [];
const NO_ROLLUPS: Record<string, Rollup> = {};

function SidebarBody() {
  const searchChord = useChordHint('palette.open');
  const left = useSidebarView((s) => s.state);
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const inProjects = searching || left.view === 'projects';
  const rowRecords = useWhileShown(sessionsStore, selectRowRecords);
  const records = useWhileShown(sessionsStore, (s) => (inProjects ? selectListRecords(s).records : NONE));
  const digests = useWhileShown(sessionsStore, (s) => (inProjects ? selectListDigests(s) : NONE));
  const listedSessions = useWhileShown(sessionsStore, (s) => (inProjects ? s.listed : NONE));
  const turnsSeen = useWhileShown(sessionsStore, (s) => (inProjects ? s.turnsSeen : NONE));
  const told = useWhileShown(sessionsStore, (s) => (inProjects ? listTold(s) : NONE)); // RW10 G3
  const reconnecting = useWhileShown(sessionsStore, (s) => s.reconnecting); // a read of this Mac's sessions is refused
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const registry = useWhileShown(sessionsStore, (s) => s.registry);
  const allKnownProjects = useWhileShown(sessionsStore, selectProjectOrder);
  const hiddenProjects = useWhileShown(sessionsStore, selectHiddenProjects);
  const items = useWhileShown(attentionStore, (s) => (inProjects ? s.bySession : NONE));
  const local = ipc.localMachine;
  const index = useWhileShown(sessionsStore, (s) => selectOrgIndex(s, local));
  const machines = useMachines((s) => s.machines);
  const people = usePeople((s) => s.on); // the rows drawing other people's sessions
  const spawned = useSpawnedHere((s) => s.leading); // the sessions started from this window
  const sort = useLayout((s) => s.regions.sidebar.sort);
  const filing = useFiling();
  const nameOf = useGroupNames();
  const places = usePlaces(inProjects);

  // ---- what is selected ----
  // The session whose space is shown, never one that is a tab in it. Under a page no row is: what is behind it is not on screen
  const selectedTab = useLayout((s) => (pageOpen(s) ? null : s.shown));
  // A listed row clicked with no opener for its lane is the selection until the shown tab changes or another row is
  // clicked. Cleared, not just passed over, at the first render with another tab, so the tab it was picked over coming
  // back does not bring it back.
  const [picked, setPicked] = useState<{ id: AppSessionId; over: AppSessionId | null } | null>(null);
  if (picked !== null && picked.over !== selectedTab) setPicked(null);
  const page = useLayout(pageOpen);
  const selected = page ? null : picked !== null && picked.over === selectedTab ? picked.id : selectedTab;

  const [projectFilter, setProjectFilter] = useState<ReadonlySet<ProjectKey> | null>(null);
  const [allProjects, setAllProjects] = useState(false); // the projects' own "Show more", for this run
  const [limits, setLimits] = useState<ReadonlyMap<string, number>>(new Map()); // each long list's, for this run
  const [dragged, setDragged] = useState<AppSessionId | null>(null);

  // What a row and the window's listeners tell the sidebar, by the last render's functions
  const heard = useRef<Omit<TreeContextValue, 'marks'> & { leave(): void }>(null!);

  // ---- who is in the list ----
  const [focused, setFocused] = useState<string | null>(null); // the item the keyboard was on last
  const [menuTarget, setMenuTarget] = useState<MenuTarget | null>(null);
  const [pointerWithin, setPointerWithin] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const pointerOwner = useRef<Node | null>(null);
  const focusOwner = useRef<Node | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDivElement>(null);
  // The list, and what its rows open over the window (their cards and menus, whose events reach here through React). The
  // search and the destinations above it move nothing, and hold nothing still.
  const inList = (target: Node, sidebar: HTMLElement) => !sidebar.contains(target) || scroller.current?.contains(target) === true;
  const ownPointer = (target: EventTarget, sidebar: HTMLElement) => {
    const within = inList(target as Node, sidebar);
    // Row and portal shells survive incidental icon and text replacement; their own removal still ends the ownership
    pointerOwner.current = within ? ((target as Element).closest('[role="treeitem"], [role="dialog"], [role="menu"]') ?? scroller.current) : null;
    setPointerWithin(within);
  };
  const releaseRemoved = useCallback((removed: Node) => {
    if (pointerOwner.current && removed.contains(pointerOwner.current)) {
      pointerOwner.current = null;
      setPointerWithin(false);
    }
    if (focusOwner.current && removed.contains(focusOwner.current)) {
      focusOwner.current = null;
      setFocusWithin(false);
    }
  }, []);
  useEffect(() => {
    // Cleared at document capture first; this subtree's React capture renews the ownership for its own controls, portals
    // included. A focus elsewhere so also clears an ownership left by a removed portal.
    const clearFocus = () => { focusOwner.current = null; setFocusWithin(false); };
    document.addEventListener('focusin', clearFocus, true);
    return () => document.removeEventListener('focusin', clearFocus, true);
  }, []);

  // ---- the places, held still while someone is in the list ----
  const snoozing = useSnoozeMenuFor() !== null;
  const over = pointerWithin || menuTarget !== null || snoozing;
  const holding = over || focusWithin;
  const focusedSession = focusWithin ? sessionOfNode(focused) : null;
  const { arranged: held, unlisted } = useHeldPlaces(places, holding, `${left.view} ${left.project ?? ''}`, { pointer: over, focused: focusedSession, own: spawned });
  const leading = useHeldSet(spawned, holding); // the first turn's end moves no row by itself either
  const { arranged, staying, stay, release } = useStay(held);
  // A row that stays is left when the keyboard goes to anything that is not its own menu or a dialog over the window. A
  // press moves the keyboard before it is a click, so the row goes after the click has reached what was pressed: gone at
  // once, the rows below would move up under the pointer between the two.
  const press = useRef({ down: false, left: false });
  useEffect(() => {
    const down = () => { press.current.down = true; };
    const up = () => void setTimeout(() => {
      const { left } = press.current;
      press.current = { down: false, left: false };
      if (left) heard.current.leave();
    });
    const ends = ['pointerup', 'pointercancel', 'dragend'] as const;
    document.addEventListener('pointerdown', down, true);
    for (const end of ends) document.addEventListener(end, up, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      for (const end of ends) document.removeEventListener(end, up, true);
    };
  }, []);
  useEffect(() => {
    if (staying === null) return;
    const leave = () => {
      if (press.current.down) press.current.left = true;
      else release();
    };
    const away = (target: Element | null) => target === null || (target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]') === null && sessionOfNode(target.closest('[data-tree-id]')?.getAttribute('data-tree-id')) !== staying);
    const onFocusIn = (event: FocusEvent) => away(event.target as Element) && leave();
    const onFocusOut = (event: FocusEvent) => event.relatedTarget === null && document.hasFocus() && (event.target as Element).isConnected && (event.target as Element).closest('[data-tree-id]') !== null && leave();
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [staying, release]);

  // ---- the Attention view ----
  const drafts = useDrafts();
  const openLists = useMemo(() => new Set<PlacementKey>(left.open), [left.open]);
  const openTeams = useFleetView((s) => s.state.sidebarTeams);
  const teams = useMemo(() => new Set(openTeams), [openTeams]);
  const [keepLists] = useState(() => keepDrawn<AttentionLists>());
  const [keepTally] = useState(() => keepSame<Tally>());
  const lists = useMemo(() => keepLists((drawn) => attentionLists(arranged.values(), { records: rowRecords, teams, leading, drafts, open: openLists, limits, drawn: holding ? drawn : null })), [arranged, rowRecords, teams, leading, drafts, openLists, limits, holding, keepLists]);
  const needed = lists.attention.groups.length > 0;
  const coverage = useUnreported(needed, over && needed, !inProjects && left.open.includes('attention'));
  const tally = useMemo(() => {
    const now = placements([...places.values()].filter((listing) => listing.inAttention));
    const counts = countsOf(now);
    return keepTally({ ...counts, working: counts.working + drafts.length, quiet: now.quiet.length, nextWake: nextWake(now) });
  }, [places, drafts, keepTally]);

  // ---- the projects ----
  const seen = useMemo(() => seenActivity(listedSessions, turnsSeen, told), [listedSessions, turnsSeen, told]);
  // A session of no project in a folder MAWS lists nothing of is in the Attention view alone, so this Mac's own row stands
  // for the chats, and only while there is one. One not started yet counts: a folder on another machine that is no
  // project of it has no other row here. Until this Mac has answered, any draft is filed there for want of its project
  const localLoaded = useMachines((s) => s.loaded.has(local));
  const chats = useMemo(
    () => inProjects && ([...places.values()].some((listing) => listing.inProject && listing.group === CHATS) || (localLoaded && drafts.some((draft) => draft.group === CHATS))),
    [inProjects, places, localLoaded, drafts],
  );
  // Every project with a row of its own, the ones nobody added included, so a session is found and filed under the same
  // project here as in the map of places
  const ranked = useMemo(
    () =>
      !inProjects ? NO_ENTRIES : projectList({ records, digests, projects, local, machineName: (m) => machineName(machines, m, local), alsoListed: filing.all, listed: listedSessions, people, seen, chats, registry }).map((entry) =>
        entry.machine === null ? entry : { ...entry, name: entry.machine === local ? NO_PROJECT_WORDS : SIDEBAR.noProjectOn(entry.name) },
      ),
    [inProjects, records, digests, projects, local, machines, filing, listedSessions, people, seen, chats, registry],
  );
  // Held only once they are on screen: opened with the pointer at rest here, they are listed as they stand then
  const [projectsDrawn, setProjectsDrawn] = useState(inProjects);
  if (projectsDrawn !== inProjects) setProjectsDrawn(inProjects);
  const holdingProjects = holding && projectsDrawn && inProjects;
  const order = useHeldOrder(useMemo(() => ranked.map((entry) => entry.key), [ranked]), holdingProjects, sort);
  const entries = useMemo(() => holdOrder(ranked, order, (entry) => entry.key), [ranked, order]);
  const groupOf = (entry: ProjectEntry): GroupKey => (entry.machine === local ? CHATS : entry.key);
  // What each project's row counts: yours alone, and as the sessions stand now
  const [keepRollups] = useState(() => keepSame<Record<string, Rollup>>());
  const rollups = useMemo(() => {
    if (!inProjects) return NO_ROLLUPS;
    const byGroup = new Map<GroupKey, Listing[]>();
    for (const listing of places.values()) if (listing.inProject && listing.mine) byGroup.set(listing.group, [...(byGroup.get(listing.group) ?? []), listing]);
    return keepRollups(Object.fromEntries([...byGroup].map(([key, rows]): [string, Rollup] => {
      const at = placements(rows);
      const calm = (listing: Listing) => (listing.placed.why === 'blocked' && calmWaiting(items.get(listing.id) ?? []) ? { calm: true as const } : {});
      return [key, { waiting: at.attention.length, working: countsOf(at).running, tone: waitingTone(at.attention.map(calm)) }];
    })));
  }, [inProjects, places, items, keepRollups]);
  const rollupOf = (entry: ProjectEntry): Rollup => rollups[groupOf(entry)] ?? NO_ROLLUP;

  const listable = useMemo(
    () =>
      entries.filter((entry) => {
        if (entry.machine !== null) return entry.machine !== local || chats || entry.others > 0;
        if (projectFilter?.has(entry.key) === true) return true;
        // One nobody added stands for its sessions alone
        return filing.classOf(entry.key) !== 'scratch' && (entry.project?.discovered !== true || entry.sessions.length + entry.listed.length + entry.others > 0 || rollups[entry.key] !== undefined);
      }),
    [entries, filing, projectFilter, chats, local, rollups],
  );
  // The open project goes by its row's key, which a project gets once its machine has derived it
  const openKey = left.project === null ? null : entries.some((entry) => entry.key === left.project) ? left.project : (() => {
    const project = projects.get(left.project as ProjectId);
    return project === undefined ? null : index.keyOf(project);
  })();
  // The projects listed past the first ones because something in them waits; under the pointer none comes and none goes
  const raised = useHeldSet(useMemo(() => new Set(Object.keys(rollups).filter((key) => rollups[key].waiting > 0)), [rollups]), holdingProjects, over);
  // Read only by a search, so a session's place moving draws no project again. One put under another project is found there
  const byFacts = useMemo(() => listedFacts({ told }, index), [told, index]);
  const matches = useMemo(() => ({ record: sessionMatcher(query, projects), listed: listedMatcher(query, byFacts) }), [query, projects, byFacts]);
  const matched = useMemo(() => {
    if (!searching) return null;
    const by = new Map<ProjectKey, AppSessionId[]>();
    const keys = new Map(entries.map((entry): [GroupKey, ProjectKey] => [entry.machine === local ? CHATS : entry.key, entry.key]));
    const find = (group: GroupKey, id: AppSessionId) => {
      const key = keys.get(group);
      if (key !== undefined) by.set(key, [...(by.get(key) ?? []), id]);
    };
    // One moved by hand is found where it stands, though its own project may be out of the list
    for (const { id, group, home, inProject } of arranged.values()) {
      if (group === home || !inProject) continue;
      const [record, listing] = [records.get(id), listedSessions.get(id)];
      if (record !== undefined ? matches.record(record) : listing !== undefined && matches.listed(listing)) find(group, id);
    }
    for (const entry of entries) {
      for (const id of [...entry.sessions.filter(matches.record).map((record) => record.appId), ...entry.listed.filter(matches.listed).map((session) => session.appId)]) {
        const at = arranged.get(id);
        if (at === undefined || at.group === at.home || !at.inProject) by.set(entry.key, [...(by.get(entry.key) ?? []), id]);
      }
    }
    return by;
  }, [searching, entries, local, matches, arranged, records, listedSessions]);
  const { listed, folded } = useMemo(() => {
    if (matched !== null) return { listed: filterProjectList(entries, query, projects, (entry) => matched.has(entry.key)), folded: false };
    if (projectFilter !== null) return { listed: listable.filter((entry) => entry.machine === null && projectFilter.has(entry.key)), folded: false };
    const real = listable.filter((entry) => entry.machine === null);
    const first = allProjects ? real : real.filter((entry, at) => at < PROJECTS_FIRST || entry.key === openKey || raised.has(entry.key));
    return { listed: [...first, ...listable.filter((entry) => entry.machine !== null)], folded: first.length < real.length };
  }, [matched, entries, query, projects, projectFilter, listable, allProjects, openKey, raised]);

  const folds = useMemo(() => new Set<ProjectFold>(left.inProject), [left.inProject]);
  const [keepProject] = useState(() => keepDrawn<ProjectLists | null>());
  const openGroup = searching || openKey === null ? null : (entries.find((entry) => entry.key === openKey) ?? null);
  const openLocal = openGroup?.machine === local;
  const projectAt = useMemo(() => {
    if (openKey === null || !inProjects) return keepProject(() => null);
    const group: string = openLocal ? CHATS : openKey;
    const rows = [...arranged.values()].filter((listing) => listing.inProject && listing.group === group && (listing.mine || people.has(openKey as ProjectKey)));
    return keepProject((drawn) => projectLists(rows, { records: rowRecords, teams, leading, drafts: drafts.filter((draft) => draft.group === group), sort, open: folds, limits, drawn: holding ? drawn : null }));
  }, [inProjects, arranged, openKey, openLocal, people, rowRecords, teams, leading, drafts, sort, folds, limits, holding, keepProject]);

  const found = useMemo(() => (matched === null ? null : new Map(listed.map((entry) => [entry.key, foundRows(matched.get(entry.key) ?? [], arranged, rowRecords)]))), [matched, listed, arranged, rowRecords]);
  const shown: ShownProject[] = useMemo(
    () => listed.map((entry) => (found === null ? { entry, open: entry.key === openKey } : { entry, open: true, found: found.get(entry.key)! })),
    [listed, found, openKey],
  );
  const moreAt = folded ? shown.filter(({ entry }) => entry.machine === null).length : -1; // before the machines' rows

  // ---- the keyboard ----
  // The items on screen, in order: what the arrow keys walk
  const nodes = useMemo(() => {
    if (!inProjects) return attentionNodes(lists, openLists);
    const more: TreeNode = { id: MORE_PROJECTS, kind: 'more', parent: null };
    const out = shown.flatMap(({ entry, open, found }, at): TreeNode[] => {
      const id = projectNodeId(entry.key);
      return [
        ...(at === moreAt ? [more] : []),
        { id, kind: 'head', expanded: open, parent: null },
        ...(found !== undefined ? rowNodes(found, id) : open && projectAt !== null ? projectNodes(id, projectAt, folds) : []),
      ];
    });
    return moreAt === shown.length ? [...out, more] : out;
  }, [inProjects, lists, openLists, shown, moreAt, projectAt, folds]);
  const selectedNode = selected === null ? null : sessionNodeId(selected);
  const tabStop = nodes.some((n) => n.id === focused) ? focused : nodes.some((n) => n.id === selectedNode) ? selectedNode : (nodes[0]?.id ?? null);

  const [marks] = useState(createTreeMarks);
  const menuFor = menuTarget?.kind === 'session' ? menuTarget.appSessionId : null;
  useLayoutEffect(() => marks.setState({ tabStop, selected, menuFor }), [marks, tabStop, selected, menuFor]);
  // What a row tells the sidebar, one object for the run, so no row draws again for a new function
  useLayoutEffect(() => {
    heard.current = {
      onFocusItem: (id) => setFocused(id),
      onPick: (id) => setPicked({ id, over: selectedTab }),
      stay,
      onLeave: (id) => staying === id && release(),
      onTeam: (id, open) => foldTeam('sidebarTeams', id, open),
      onDrag: (id) => setDragged(id),
      leave: release,
    };
  });
  const [tree] = useState((): TreeContextValue => ({
    marks,
    onFocusItem: (id) => heard.current.onFocusItem(id),
    onPick: (id) => heard.current.onPick(id),
    stay: (id) => heard.current.stay(id),
    onLeave: (id) => heard.current.onLeave(id),
    onTeam: (id, open) => heard.current.onTeam(id, open),
    onDrag: (id) => void setTimeout(() => heard.current.onDrag(id)), // a list that changes under a drag as it starts ends it
  }));

  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const pendingFocus = useRef<string | null>(null); // an item to focus once a render shows it
  const opened = useRef<string | null>(null); // a list just opened: its heading stays in view wherever the list stands, so its rows are brought there too
  const shownBefore = useRef<ReadonlySet<string> | null>(null); // or the first item that was not on screen: what a "Show more" adds
  const itemElement = useCallback((id: string) => scroller.current?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(id)}"]`) ?? null, []);
  const focusItem = useCallback(
    (id: string) => {
      const element = itemElement(id);
      if (element) element.focus();
      else pendingFocus.current = id;
    },
    [itemElement],
  );
  // The item the keyboard was on has left its place, by the person's act or by itself: the keyboard goes to its
  // neighbour there. An item drawn anew where it was keeps the keyboard, and the pointer that was on it. Only a keyboard
  // the list held is placed: its owner, which this commit removed. Before the reconcile below, which lets that owner go.
  const drawnBefore = useRef(nodes);
  useLayoutEffect(() => {
    const before = drawnBefore.current;
    drawnBefore.current = nodes;
    const pointed = pointerOwner.current;
    const under = pointed instanceof Element && !pointed.isConnected ? (pointed.closest('[data-tree-id]')?.getAttribute('data-tree-id') ?? null) : null;
    if (under !== null && standsWhere(before, nodes, under)) pointerOwner.current = itemElement(under);
    const owner = focusOwner.current;
    if (!(owner instanceof Element) || owner.isConnected) return;
    const id = owner.closest('[data-tree-id]')?.getAttribute('data-tree-id') ?? (owner.closest('[role="menu"]') !== null ? focused : null);
    const next = id === null ? null : standsWhere(before, nodes, id) ? id : neighbourOf(before, nodes, id);
    if (next !== null) focusItem(next);
  }, [nodes, focused, focusItem, itemElement]);
  useLayoutEffect(() => {
    // Removing a row can leave out leave and blur, and move the focus to the body without a focusin. After this commit
    // the targets that survived it, and a focus its children moved, keep their ownership.
    for (const owner of [pointerOwner.current, focusOwner.current]) {
      if (owner && !owner.isConnected) releaseRemoved(owner);
    }
  });
  useEffect(() => {
    if (shownBefore.current !== null) {
      const shown = shownBefore.current;
      shownBefore.current = null;
      const next = nodes.find((node) => !shown.has(node.id));
      if (next !== undefined) pendingFocus.current = next.id;
    }
    const element = pendingFocus.current === null ? null : itemElement(pendingFocus.current);
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });

  useLayoutEffect(() => {
    if (opened.current === null) return;
    const list = scroller.current?.querySelector(`[data-list="${opened.current}"] > [role="group"]`);
    opened.current = null;
    list?.scrollIntoView?.({ block: 'nearest' });
  });

  // A project revealed from outside (`reveal.ts`, the ⌘K palette) is open in the Projects view by now; here the search
  // clears and the folded projects show, so its row is on screen, and takes the focus after the render that shows it
  // (and that lifts a collapsed sidebar's `inert`).
  useEffect(
    () =>
      registerProjectRevealer((key) => {
        setQuery('');
        setProjectFilter(null);
        setAllProjects(true);
        setFocused(null);
        pendingFocus.current = projectNodeId(key);
        rerender(); // the row may be on screen already: the focus effect still runs
      }),
    [],
  );

  // ---- the headings and buttons ----
  const view = useSidebarView.getState;
  const forgetLimits = (...keys: string[]) => setLimits(new Map([...limits].filter(([key]) => !keys.includes(key)))); // a list opened again shows its first rows
  const toggleProject = (key: ProjectKey) => {
    if (searching) return; // a search shows its matches open without changing what is
    forgetLimits('top', 'snoozed', 'quiet', 'completed');
    view().openProject(key === openKey ? null : key);
  };
  const toggle = (id: string) => {
    if (id.startsWith('p:')) return toggleProject(id.slice(2) as ProjectKey);
    const at = nodes.find((node) => node.id === id);
    if (at?.kind === 'row' && at.expanded !== undefined) return foldTeam('sidebarTeams', at.session, !at.expanded);
    if (at?.kind !== 'head') return;
    const list = id.slice(id.indexOf(':') + 1);
    forgetLimits(list);
    if (id.startsWith('list:') && !at.expanded) opened.current = list;
    if (id.startsWith('list:')) view().fold(list as AttentionFold, !at.expanded);
    else view().foldInProject(list as ProjectFold, !at.expanded);
  };
  const showMore = (id: string) => {
    if (id === ARCHIVED) return openDialog({ kind: 'archived', projectId: null });
    shownBefore.current = new Set(nodes.map((node) => node.id));
    if (id === MORE_PROJECTS) return setAllProjects(true);
    const list = id.slice(id.indexOf(':') + 1);
    setLimits(new Map(limits).set(list, (limits.get(list) ?? (list === 'top' ? PROJECT_FIRST : LIST_FIRST)) + LIST_MORE));
  };
  const onTreeKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).getAttribute('data-tree-id');
    if (id === null || event.metaKey || event.ctrlKey || event.altKey) return; // a key on a control inside a row is the control's
    const command = treeCommand(nodes, id, event.key);
    if (!command) return;
    event.preventDefault();
    if (command.kind === 'focus') focusItem(command.id);
    else if (command.kind === 'toggle') toggle(command.id);
    else showMore(command.id);
  };

  // Each search starts at the top, and leaving it goes back to where the list was
  const beforeSearch = useRef<number | null>(null);
  const changeQuery = (value: string) => {
    if (!searching && value.trim()) beforeSearch.current = scroller.current?.scrollTop ?? null;
    setQuery(value);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (query.trim()) {
      el.scrollTop = 0;
    } else if (beforeSearch.current !== null) {
      el.scrollTop = beforeSearch.current;
      beforeSearch.current = null;
    }
  }, [query]);
  const matchCount = searching ? shown.reduce((count, { found }) => count + (found?.length ?? 0), 0) : 0;
  const selectedKey = selected === null ? null : (listable.find((entry) => entry.machine === null && entry.key === places.get(selected)?.group)?.key ?? null);
  const draggedGroup = dragged === null ? null : (places.get(dragged)?.group ?? null);
  const moreProjects = <WordRow id={MORE_PROJECTS} label={SHOW_MORE} level={1} onPress={showMore} />;

  return (
    <TreeContext.Provider value={tree}>
      <SidebarInteractionContext.Provider value={releaseRemoved}>
      <div className="group/sidebar flex min-h-0 flex-1 flex-col"
        onPointerEnter={(event) => ownPointer(event.target, event.currentTarget)}
        onPointerOverCapture={(event) => ownPointer(event.target, event.currentTarget)}
        onPointerLeave={() => { pointerOwner.current = null; setPointerWithin(false); }}
        onFocusCapture={(event) => {
          if (!inList(event.target, event.currentTarget)) return;
          focusOwner.current = event.target;
          setFocusWithin(true);
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) { focusOwner.current = null; setFocusWithin(false); }
        }}>
        <SidebarDestinations searching={searching}>
          <div ref={search}>
            <Search value={query} onChange={changeQuery} label="Search projects and sessions" onSearch={openPalette} chord={searchChord} onLeave={() => {
              const first = searching ? (nodes.find((node) => node.kind === 'row')?.id ?? nodes[0]?.id) : tabStop;
              if (first) focusItem(first);
            }} />
            <div role={searching ? 'status' : undefined} aria-live="polite" className="px-2 text-ui-sm text-fg-muted">
              {searching && (listed.length === 0 ? 'No projects match' :
                `${listed.length} project${listed.length === 1 ? '' : 's'} · ${matchCount} session${matchCount === 1 ? '' : 's'}`)}
            </div>
            {searching && <button type="button" onClick={() => openConversationSearch(query.trim())}
              className="mb-1 w-full rounded-sm px-2 py-1.5 text-left text-ui-sm text-fg-muted outline-focus hover:bg-bg-hover focus-visible:outline-2">
              {SEARCH_IN_CONVERSATIONS}
            </button>}
          </div>
        </SidebarDestinations>
        {!searching && <ViewSwitch view={left.view} onChange={(next) => view().show(next)} />}
        <HubNotice /* P5 O7 M2 (A2): once, while the hub can't be reached and another machine still is */ />
        <OrgWarning /* board ticket 1331: the org state nears the age at which every Mac refuses remote requests */ />
        <ContextMenu.Root modal={false} onOpenChange={(isOpen) => !isOpen && setMenuTarget(null)}>
          <ContextMenu.Trigger asChild>
            <div
              ref={scroller}
              id="sidebar-list"
              role={searching ? undefined : 'tabpanel'}
              aria-label={searching ? undefined : SIDEBAR[left.view]}
              data-testid="sidebar-tree"
              onContextMenu={(event) => {
                const target = menuTargetOf(event.target as Element);
                if (target) setMenuTarget(target);
                else event.preventDefault(); // no row, no menu
              }}
              className="min-h-0 flex-1 overflow-y-auto px-2 [scrollbar-width:none]" /* no padding at its foot: the headings stick to it */
            >
              {!inProjects ? (
                <div role="tree" aria-label={SIDEBAR.attention} onKeyDown={onTreeKeyDown} onClickCapture={() => setPicked(null)}>
                  <AttentionList lists={lists} tally={tally} unlisted={unlisted} open={openLists} nameOf={nameOf} coverage={coverage} reconnecting={reconnecting} onToggle={toggle} onMore={showMore} />
                </div>
              ) : (
                <>
                  {!searching && (
                    <SectionHeading title={projectCount(listed, listable)} status={reconnecting ? RECONNECTING : ''}>
                      <ProjectFilter projects={allKnownProjects} index={index} current={selectedKey} selected={projectFilter} onChange={setProjectFilter} />
                      <SortMenu sort={sort} />
                      <AddProject />
                    </SectionHeading>
                  )}
                  {listable.length === 0 && !searching && !reconnecting && <EmptyProjects /* not while this Mac's read is refused */ />}
                  {listed.length > 0 && (
                    <div role="tree" aria-label={SIDEBAR.projects} onKeyDown={onTreeKeyDown} onClickCapture={() => setPicked(null)} /* a listed row picks itself after this */ className="flex flex-col gap-px last:pb-2">
                      {shown.map(({ entry, open, found }, at) => (
                        <Fragment key={entry.key}>
                          {at === moreAt && moreProjects}
                          <ProjectRow entry={entry} rollup={rollupOf(entry)} open={open} lists={open ? projectAt : null} folds={open ? folds : NO_FOLDS} dropping={open && draggedGroup === groupOf(entry)} found={found} onToggle={toggleProject} onToggleFold={toggle} onMore={showMore} />
                        </Fragment>
                      ))}
                      {moreAt === shown.length && moreProjects}
                    </div>
                  )}
                  {!searching && (
                    <div className="mt-1 pb-2">
                      {(hiddenProjects.length > 0 || registry.removals.length > 0) && <EndLink onPress={() => openDialog({ kind: 'hiddenProjects' })}>Hidden projects…</EndLink>}
                      <EndLink onPress={() => openDialog({ kind: 'archived', projectId: null })}>{SIDEBAR.archived}</EndLink>
                    </div>
                  )}
                  {!searching && <Machines offersPeople={({ ref }) => entries.some((entry) => entry.machine === ref && (entry.others > 0 || people.has(entry.key)))} />}
                </>
              )}
            </div>
          </ContextMenu.Trigger>
          <SidebarMenuContent target={menuTarget} />
        </ContextMenu.Root>
        <ResumeChooserHost />
      </div>
      </SidebarInteractionContext.Provider>
    </TreeContext.Provider>
  );
}

const RECONNECTING = 'reconnecting';
const projectCount = (listed: readonly ProjectEntry[], listable: readonly ProjectEntry[]): string => {
  const real = (entries: readonly ProjectEntry[]) => entries.filter((entry) => entry.machine === null).length;
  return SIDEBAR.projectCount(real(listed), real(listable));
};

// What the list ends with, to the lists it leaves out
const EndLink = ({ onPress, children }: { onPress(): void; children: ReactNode }) => (
  <button type="button" onClick={onPress} className="flex h-(--row-h) w-full cursor-default items-center rounded-sm pr-2 pl-[30px] text-left text-ui-sm text-fg-muted outline-focus select-none hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
    {children}
  </button>
);

const SORTS: { value: SidebarSort; label: string }[] = [
  { value: 'priority', label: 'Priority' },
  { value: 'recency', label: 'Recency' },
];

// The order of the open project's sessions inside what needs attention and what is in work.
function SortMenu({ sort }: { sort: SidebarSort }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <IconButton label="Sort sessions" className="size-6!">
          <SortIcon className="size-4" />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-36 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
          <DropdownMenu.RadioGroup value={sort} onValueChange={(value) => useLayout.getState().setSidebar({ sort: value as SidebarSort })}>
            {SORTS.map(({ value, label }) => (
              <DropdownMenu.RadioItem
                key={value}
                value={value}
                className="flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover"
              >
                <span className="w-3 text-accent">
                  <DropdownMenu.ItemIndicator>●</DropdownMenu.ItemIndicator>
                </span>
                {label}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// While narrowing, the results take the destinations' space; New chat stays in reach.
function SidebarDestinations({ children, searching = false }: { children: ReactNode; searching?: boolean }) {
  return <nav aria-label="App destinations" className="shrink-0 px-2.5 pt-2 pb-1">
    {children}
    {!searching && (
      <>
        <NewChatRow />
        <FleetRow />
        <DestinationRow kind="projects" />
        <DestinationRow kind="pulls" />
        <ArtifactsRow />
        <DestinationRow kind="customize" />
      </>
    )}
  </nav>;
}

// UX wave U7b: a row is current while its page is open.
const isCurrent = (state: LayoutState, page: Destination['kind']): boolean => state.destination?.kind === page;

const PAGES = {
  projects: { open: openProjects, Icon: ProjectsIcon },
  pulls: { open: openPulls, Icon: PullIcon },
  customize: { open: openCustomize, Icon: CustomizeIcon },
} as const;

function DestinationRow({ kind }: { kind: keyof typeof PAGES }) {
  const current = useLayout((s) => isCurrent(s, kind));
  const { open, Icon } = PAGES[kind];
  return <PageRowMenu kind={kind}><button type="button" aria-current={current ? 'page' : undefined} {...pageRowPress(kind, () => open())}
    className={`flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm pr-1 pl-2 text-ui text-fg outline-focus select-none focus-visible:outline-2 ${current ? 'bg-bg-active font-medium' : 'hover:bg-bg-hover'}`}>
    <Icon />
    <span className="min-w-0 flex-1 truncate text-left">{DESTINATION.names[kind]}</span>
  </button></PageRowMenu>;
}

// Board ticket 815: greyed, it keeps Tab and its reason is its tip; otherwise it has none, its shortcut drawn in the row
// on pointing and on focus, and its description.
function NewChatRow() {
  const canCreate = useSessionCreatorRegistered();
  const chord = useChordHint('session.new');
  const why = canCreate ? null : NOT_HERE;
  return (
    <Tip content={why} description={why ?? chord} {...unavailableClickProps(why)}>
      <button
        type="button"
        aria-label={NEW_CHAT}
        onClick={() => void newChat()}
        className={`group/new flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm pr-1 pl-2 text-ui text-fg outline-focus select-none hover:bg-bg-hover focus-visible:outline-2 ${UNAVAILABLE_LOOK}`}
      >
        <NewChatIcon />
        <span className="min-w-0 flex-1 truncate text-left">{NEW_CHAT}</span>
        {chord && <kbd className="font-ui text-ui-sm text-fg-faint opacity-0 group-hover/new:opacity-100 group-focus-visible/new:opacity-100">{chord}</kbd>}
      </button>
    </Tip>
  );
}

const NOT_HERE = 'Not available here'; // a greyed control's reason, its tip and its description


// P3-G (§D5): Artifacts, under New chat in its row style, opens or activates the singleton Artifacts tab (the action
// `artifacts.open` does the same from the palette and the View menu); it reads as the current page while that tab is
// the one shown.
function ArtifactsRow() {
  const current = useLayout((s) => isCurrent(s, 'library'));
  return (
    <PageRowMenu kind="library">
      <button
        type="button"
        aria-current={current ? 'page' : undefined}
        {...pageRowPress('library', openArtifacts)}
        className={`flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm pr-1 pl-2 text-ui text-fg outline-focus select-none focus-visible:outline-2 ${current ? 'bg-bg-active font-medium' : 'hover:bg-bg-hover'}`}
      >
        <ArtifactsIcon />
        <span className="min-w-0 flex-1 truncate text-left">Artifacts</span>
      </button>
    </PageRowMenu>
  );
}


function EmptyProjects() {
  return <p className="m-0 px-2.5 py-2 text-ui-sm text-fg-muted">No projects yet</p>;
}

// Until both snapshots have loaded: the search field and a few placeholder rows.
function SidebarSkeleton() {
  return (
    <>
    <SidebarDestinations><div className="mx-0.5 mb-2.5 h-8 rounded-sm border border-border" /></SidebarDestinations>
    <div className="min-h-0 flex-1 overflow-hidden px-2.5 py-2.5">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} data-testid="skeleton-row" aria-hidden className="flex h-9 items-center px-[9px]">
          <div className="h-2.5 w-3/5 animate-pulse rounded-sm bg-bg-active motion-reduce:animate-none" />
        </div>
      ))}
    </div>
    </>
  );
}

// UX wave U7b (O-47): the gear alone; the usage reading is the title bar's ring.
function Footer() {
  const settings = useActionEnabled('settings.open'); // C11
  const chord = useChordHint('settings.open'); // C11
  return (
    <footer className="flex min-h-[43px] items-center gap-2 border-t border-border px-4 py-[7px] text-ui-sm text-fg-muted">
      {/* C11 start: the gear opens the Settings tab (settings.open) once C11's handler is registered */}
      <NamedGlyph
        label="Workspace settings"
        tip="Settings"
        shortcut={chord}
        unavailable={settings ? null : NOT_HERE}
        onClick={() => runAction('settings.open')}
        className="ml-auto inline-flex size-7 items-center justify-center rounded-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
      >
        <GearIcon />
      </NamedGlyph>
      {/* C11 end */}
    </footer>
  );
}
