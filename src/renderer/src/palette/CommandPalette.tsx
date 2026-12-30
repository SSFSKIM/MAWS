// The ⌘K palette (charter §5.8; C5 execution document, M5; residue *Command palette*): one searchable list of sessions,
// projects and every action of the table, in a Radix Dialog with cmdk for the combobox and its keyboard. Sessions are
// found with the sidebar search's own rule (title, project name, directory), so the two agree. ⏎ opens a session in
// the focused pane and ⌘⏎ as a tab here; a project is revealed in the sidebar; an action runs through `runAction`.
// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "Search"): "Conversations" asks this Mac and each
// RL2 machine that is up (`search.ts`) and draws each machine's hits under its name ("Sessions" while only this Mac has
// any); another machine's hit with no record is its listed row. A listed session opens through its lane's opener.
// The All scope draws a typed session of another machine the same way: its listed row, by the sidebar's rule (the title),
// under the machine's name, with no listed row where a record holds the address.
// UX wave U11a M5 (S-10; its execution document's Interfaces §F): "Channels", after Projects, lists "<project> · channel"
// for each project that has one, with what waits in it; Enter opens its tab or brings it forward.
// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M4; Interfaces §E; decisions 18
// to 22; S5; P9): with nothing typed the palette opens on "Recent" (`recent.ts`), then Projects, Channels and Actions;
// with text typed it lists Sessions, the Library's matches under "Artifacts" (`artifacts.ts`, one group per machine by
// name when more than one has any), Projects, Channels and Actions, and ends on "Search the Library for “…”". What the
// rules admit is ordered by the `@` menu's scorer over the title. A row is listed only when it can run: listable, and
// with a handler; nothing is drawn greyed.
import { useDialogFocus } from '../app/dialog-focus';
import { Command } from 'cmdk';
import { Dialog, VisuallyHidden } from 'radix-ui';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { create } from 'zustand';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { fuzzyScore } from '@shared/composer/fuzzy';
import { ACTIONS, effectiveChord, idsOf, type ActionId, type ActionTable } from '@shared/keymap/actions';
import { formatChord } from '@shared/keymap/chord';
import { GlyphMark } from '../attention/GlyphMark';
import { QuietSpinner } from '../ui/spinner';
import { PALETTE } from './copy';
import { glyphFor, outOfReach } from '../attention/glyph';
import { useListedGlyph } from '../attention/use-listed-glyph'; // RW10 G3
import { enabledActions, runAction, subscribeActions } from '../keymap/actions-runtime';
import { modalHandoff } from '../keymap/modal-handoff';
import { useVisits } from '../keymap/visits'; // U6b-5a M4
import { KindIcon } from '../library/icons'; // U6b-5a M4
import { setLibraryView } from '../library/view'; // U6b-5a M4
import { openArtifacts } from '../main/artifacts'; // U6b-5a M4
import { digestOf, rowDigests } from '../sessions/told'; // RW10 G3
import { lastActivity, listedActivity } from '../sessions/activity'; // U6b-5a M4: Recent's fill
import { listedFacts, listedMatcher, sessionMatcher, type ListedFacts } from '../sidebar/derive';
import { revealProject } from '../sidebar/reveal';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { selectSeenAt, useSessions, type ListedSession } from '../stores/sessions';
import { useSettings } from '../stores/settings';
import { ipc } from '../ipc/client';
import { useNow } from '../app/use-now';
import { formatAge, listedAge, sessionAge } from '../sidebar/derive';
import { displayTitle, listedTitle } from '../sessions/title';
import { openListed } from '../sessions/remote-openers'; // P5 O7 M6
import { useMachines } from '../stores/machines'; // P5 O7 M6
import { machineName, selectOrgIndex } from '../stores/org-projects'; // P5 O7 M6
import { MachineChip } from '../app/MachineChip'; // RW10 G3
import { useShownOffline } from '../app/machine-mark'; // RW10 G3
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { conversationSnippet } from './snippet';
import { useSearch, type HitGroup as FoundGroup, type SearchHit } from './search';
import { openPlace } from '../transcript/far/open';
import { goToPlace, locatePlace } from '../transcript/far/go';
import { accessGone } from '../lane-b/access'; // RW4
import { openPaletteArtifact } from './artifacts'; // U6b-5a M4
import { artifactKey, recentRows, type RecentRow } from './recent'; // U6b-5a M4
import { CHANNEL } from '../channel/copy'; // U11a M5
import { openProjectChannel, usePaletteChannels } from '../channel/open-action'; // U11a M5

export const usePalette = create<{ open: boolean; scope: 'all' | 'sessions'; query: string }>()(() => ({ open: false, scope: 'all', query: '' }));
export const openPalette = (query = '') => usePalette.setState({ open: true, scope: 'all', query });
export const togglePalette = () => {
  // Menu accelerators arrive outside React's key handler. A focused sidebar field carries its query into ⌘K too.
  const field = document.activeElement;
  const query = field instanceof HTMLInputElement && field.hasAttribute('data-palette-query') ? field.value : '';
  usePalette.setState((state) => ({ open: !state.open, scope: 'all', query }));
};
const closePalette = () => usePalette.setState({ open: false });
export const openConversationSearch = (query = '') => usePalette.setState({ open: true, scope: 'sessions', query });

export interface PaletteEntries {
  sessions: SessionRecord[];
  listed: ListedSession[]; // another machine's listed sessions no record holds (the sidebar's rule: the title)
  projects: ProjectRecord[];
  channels: { project: string; name: string; waiting: number }[]; // U11a M5
  actions: ActionId[];
}

export function paletteEntries(
  query: string,
  input: { records: ReadonlyMap<AppSessionId, SessionRecord>; listed?: ReadonlyMap<AppSessionId, ListedSession>; facts?: ListedFacts; projects: ReadonlyMap<ProjectId, ProjectRecord>; channels?: PaletteEntries['channels'] },
  table: ActionTable = ACTIONS,
): PaletteEntries {
  const q = query.trim().toLowerCase();
  const matches = sessionMatcher(query, input.projects);
  const matchesListed = listedMatcher(query, input.facts);
  return {
    sessions: ranked([...input.records.values()].filter((r) => !r.archived && matches(r)), query, (r) => r.title.text),
    // a record at an address takes its listing's place, archived or not (the sidebar's yield rule)
    listed: ranked([...(input.listed?.values() ?? [])].filter((l) => !input.records.has(l.appId) && matchesListed(l)), query, listedTitle),
    projects: ranked([...input.projects.values()].filter((p) => !p.hidden && (q === '' || p.name.toLowerCase().includes(q) || p.directory.toLowerCase().includes(q))), query, (p) => p.name), // W11: a hidden project is not revealed
    channels: (input.channels ?? []).filter((c) => CHANNEL.title(c.name).toLowerCase().includes(q)), // U11a M5: "<name> · channel"
    actions: ranked(idsOf(table).filter((id) => listable(id, table) && (q === '' || table[id].title.toLowerCase().includes(q))), query, (id) => table[id].title),
  };
}

// U6b-5a M4 (P9; Interfaces §E): a row the palette may list. U6a: a fixed row is a key its own editor handles. A renderer
// row of a pane or of the composer is a key the element holding the keyboard handles (`useKeyChord`): the palette, which
// holds the keyboard itself, can never run it, whether or not a handler is registered. The rest is listed while it has a
// handler (`Palette`), so nothing is drawn that cannot run.
export const listable = (id: ActionId, table: ActionTable): boolean => {
  const row = table[id];
  return !row.fixed && !(row.sink === 'renderer' && (row.scope === 'pane' || row.scope === 'composer'));
};

// U6b-5a M4 (decision 19): ranking orders what the rules admit and admits nothing new. Best first by the `@` menu's
// scorer over the title; an entry whose title does not hold the text (a session found by its folder, project or branch
// alone, an artifact by its text) has no score and follows; ties keep the order they came in.
function ranked<T>(items: readonly T[], query: string, titleOf: (item: T) => string): T[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [...items];
  return items
    .map((item, at) => {
      const title = titleOf(item);
      return { item, at, score: title.toLowerCase().includes(q) ? (fuzzyScore(q, title) ?? -Infinity) : -Infinity };
    })
    .sort((a, b) => (a.score === b.score ? a.at - b.at : b.score - a.score))
    .map(({ item }) => item);
}

// The actions with a handler, re-read when a registration changes (the key is a string, so a snapshot is stable).
const handledKey = (): string => enabledActions().sort().join('\n');
function useHandled(): ReadonlySet<string> {
  const key = useSyncExternalStore(subscribeActions, handledKey);
  return new Set(key.split('\n'));
}

// Bound item registration and subscriptions; filtering still searches the complete index.
const RESULT_LIMIT = 50;

// P5 O7 M6: one machine's hits as the palette draws them, each a record (not archived) or, wanting one, a listed row.
type ListedEntry = { appId: AppSessionId; snippet: string | null; hit?: SearchHit } & ({ kind: 'record'; record: SessionRecord } | { kind: 'listed'; listed: ListedSession });
type HitEntry = ListedEntry | { appId: AppSessionId; snippet: string | null; kind: 'ended'; hit: SearchHit };
interface HitGroup { machine: MachineRef; entries: HitEntry[] }

function hitGroups(
  search: FoundGroup[], records: ReadonlyMap<AppSessionId, SessionRecord>, listed: ReadonlyMap<AppSessionId, ListedSession>,
  titles: ListedSession[], selected: string,
): HitGroup[] {
  const byMachine = new Map(search.map(({ machine }) => [machine, new Map<AppSessionId, HitEntry>()]));
  // The listed name may not occur in the transcript. Insert titles first; a hit at the same address
  // supplies its snippet and place without changing the title's rank or consuming a second slot.
  for (const row of titles) {
    if (accessGone(row.appId) !== null) continue;
    let matches = byMachine.get(row.machine);
    if (!matches) {
      matches = new Map();
      byMachine.set(row.machine, matches);
    }
    matches.set(row.appId, { appId: row.appId, snippet: null, kind: 'listed', listed: row });
  }
  for (const { machine, hits } of search) {
    const matches = byMachine.get(machine)!;
    for (const hit of hits) {
      const { appSessionId: appId, snippet } = hit;
      if (accessGone(appId) !== null) continue; // RW4
      if (hit.ended) {
        if (hit.place || hit.locate) matches.set(appId, { appId, snippet, hit, kind: 'ended' });
        continue;
      }
      const record = records.get(appId);
      if (record) {
        if (!record.archived) matches.set(appId, { appId, snippet, hit, kind: 'record', record });
      } else {
        const row = listed.get(appId);
        if (row) matches.set(appId, { appId, snippet, hit, kind: 'listed', listed: row });
      }
    }
  }
  const groups: HitGroup[] = [];
  for (const [machine, matches] of byMachine) {
    if (!matches.size) continue;
    const entries = [...matches.values()];
    if (entries.length > RESULT_LIMIT) {
      const held = entries.findIndex((entry) => ROW.session(entry.appId) === selected);
      if (held >= RESULT_LIMIT) entries[RESULT_LIMIT - 1] = entries[held]!;
      entries.length = RESULT_LIMIT;
    }
    groups.push({ machine, entries });
  }
  return groups;
}

// The All scope's typed sessions, drawn as a search's hits are: this Mac's records and another machine's listed rows
// ranked together by the title's score, then each machine's own group, in the order of its best match, so the row ⏎
// opens is the best match whichever machine holds it (decision 19). Each list is ranked already; they are ranked
// together only when a listed row is there to merge.
function sessionGroups(entries: Pick<PaletteEntries, 'sessions' | 'listed'>, query: string): HitGroup[] {
  const records = entries.sessions.map((record): ListedEntry => ({ appId: record.appId, snippet: null, kind: 'record', record }));
  const all =
    entries.listed.length === 0
      ? records
      : ranked<ListedEntry>(
          [...records, ...entries.listed.map((row): ListedEntry => ({ appId: row.appId, snippet: null, kind: 'listed', listed: row }))],
          query,
          (entry) => (entry.kind === 'record' ? entry.record.title.text : listedTitle(entry.listed)),
        );
  const byMachine = new Map<MachineRef, HitEntry[]>();
  for (const entry of all) {
    const machine = entry.kind === 'record' ? machineOf(entry.appId) : entry.listed.machine;
    const group = byMachine.get(machine);
    if (group) group.push(entry);
    else byMachine.set(machine, [entry]);
  }
  return [...byMachine].map(([machine, entries]) => ({ machine, entries }));
}

// The value cmdk selects each kind of row by (U6b-5a M4).
const ROW = {
  session: (appSessionId: AppSessionId) => `session:${appSessionId}`,
  artifact: (machine: MachineRef, artifactId: string) => `artifact:${artifactKey(machine, artifactId)}`,
  project: (projectId: ProjectId) => `project:${projectId}`,
  channel: (project: string) => `channel:${project}`,
  action: (id: ActionId) => `action:${id}`,
  library: 'library:search',
};

// cmdk's keys that move the selection (its arrows, Home and End, and its Ctrl bindings, `vimBindings`).
const movesSelection = (event: KeyboardEvent) =>
  ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || (event.ctrlKey && ['j', 'k', 'n', 'p'].includes(event.key));

const ITEM = 'flex h-(--row-h) cursor-default items-center gap-2 rounded-sm px-2 text-ui data-[selected=true]:bg-bg-hover';
const GROUP = '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-ui-sm [&_[cmdk-group-heading]]:text-fg-muted';

export function CommandPalette() {
  const open = usePalette((s) => s.open);
  const focus = useDialogFocus();
  // UX wave U6b-3b (Decision Log 16): the palette holds nothing a person would lose, so it lends itself to an action that
  // moves the keyboard, from its own row and from the menu alike (keymap/modal-handoff.ts)
  const [{ lend, closeThen, closed }] = useState(() => modalHandoff(closePalette));
  const run = (id: ActionId) => {
    // These actions rightly refuse keys from an active modal. A palette selection is an explicit destination: wait
    // for Radix to release the dialog and restore its opener, then navigate from that real shell focus stop. UX wave
    // U6b-3b: Go to file records where the keyboard is for Esc's second step, which is the opener, not the palette's field.
    // The branch panel's sweep#4: a surface's toggle moves the keyboard too (into the tool it shows, or back to the composer
    // when it hides the column), and asks where the keyboard is as it runs. UX wave U3b, landing 2 (M7's review): a
    // transcript row acts on the focused session pane, which none is while the palette holds the keyboard.
    const afterClose = id === 'sidebar.focus' || id === 'region.focusNext' || id === 'region.focusPrevious' || id === 'files.goToFile' || id.startsWith('surface.') || id.startsWith('page.') || id.startsWith('transcript.');
    if (afterClose) {
      closeThen(() => runAction(id));
      return;
    }
    usePalette.setState({ open: false });
    runAction(id, id === 'tab.select' ? 1 : null);
  };
  return (
    <Dialog.Root open={open} onOpenChange={(next) => usePalette.setState({ open: next })}>
      <Dialog.Portal>
        <Dialog.Content
          {...focus}
          ref={lend}
          onCloseAutoFocus={(event) => {
            focus.onCloseAutoFocus(event);
            closed();
          }}
          aria-describedby={undefined}
          className="fixed top-[16%] left-1/2 z-50 w-[min(560px,90vw)] -translate-x-1/2 overflow-hidden rounded-lg border border-border-strong bg-bg-overlay text-fg"
        >
          <VisuallyHidden.Root asChild>
            <Dialog.Title>Command palette</Dialog.Title>
          </VisuallyHidden.Root>
          <Palette run={run} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Palette({ run }: { run(id: ActionId): void }) {
  const query = usePalette((s) => s.query);
  const scope = usePalette((s) => s.scope);
  const setQuery = (query: string) => usePalette.setState({ query });
  const typed = query.trim() !== '';
  const live = useSearch(scope, query);
  const recentNow = useRecent(scope === 'all' && !typed);
  // The click belongs to what was under the pointer at down, including the exact message an indexing retry may replace.
  const [press, hold] = useState<{ search: typeof live; recent: RecentRow[] } | null>(null);
  if (press && press.search.context !== live.context) hold(null);
  const search = press?.search ?? live;
  useEffect(() => {
    if (!press) return;
    let timer: ReturnType<typeof setTimeout>;
    const release = () => hold(null);
    const afterClick = () => { timer = setTimeout(release, 0); };
    window.addEventListener('pointerup', afterClick, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerup', afterClick, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
    };
  }, [press]);
  const [selected, setSelected] = useState('');
  const records = useSessions((s) => s.records);
  const listed = useSessions((s) => s.listed); // P5 O7 M6
  const projects = useSessions((s) => s.projects);
  const machines = useMachines((s) => s.machines); // P5 O7 M6
  const channels = usePaletteChannels(); // U11a M5
  const told = useSessions((s) => s.told); // RW10 G3
  const index = useSessions((s) => selectOrgIndex(s, ipc.localMachine));
  const entries = paletteEntries(query, { records, listed, facts: listedFacts({ told }, index), projects, channels });
  const handled = useHandled(); // U6b-5a M4: a row is listed while it has a handler
  const actions = entries.actions.filter((id) => handled.has(id));
  const recent = press?.recent ?? recentNow;
  const { searching } = search;
  const groups = hitGroups(search.groups, records, listed, scope === 'sessions' && typed ? entries.listed : [], selected);
  const local = ipc.localMachine;
  const typedGroups = scope === 'all' && typed ? sessionGroups(entries, query) : [];
  // "Sessions" while only this Mac has hits, as before machines; each machine's name once another's are drawn
  const headingOf = (machine: MachineRef, shown: HitGroup[]) => (shown.every((g) => g.machine === local) ? 'Sessions' : machineName(machines, machine, local));
  // U6b-5a M4 (decision 20): one group "Artifacts" while one machine has matches, else one per machine by its name
  const artifactGroups = scope === 'all' && typed
    ? search.artifacts.map(({ machine, rows }) => ({ machine, rows: ranked(rows, query, (row) => row.title) })).filter((group) => group.rows.length > 0)
    : [];
  const artifactsHeading = (machine: MachineRef) => (artifactGroups.length > 1 ? PALETTE.artifactsOn(machineName(machines, machine, local)) : PALETTE.artifacts);
  // U6b-5a M4 (S5; Decision Logs 15 (viii) and 16 (i), (ii); M4's re-reviews; the branch panel's scalpel-4#1, #2; the
  // delta review's H6): one effective selection, cmdk's controlled value, always a row that is drawn, and none while no
  // row is. In the All scope, until the person moves it, it is the first row and follows the first row as answers
  // arrive; a move is the person's key or pointer making cmdk report another row, and is forgotten at every change of the
  // text or the scope, and when its row goes. The Conversations scope keeps cmdk's selection by value while its row is
  // drawn. If it disappears, no replacement takes Enter until the person moves or edits. Following sends no event:
  // an answer that changes the first row must never look like a key to the rest of the
  // app (the window's key dispatcher, Back and Forward's hand-off). cmdk 1.1.1 neither moves its active descendant nor
  // scrolls when its controlled value changes, so the input's `aria-activedescendant` is kept on the effective row here,
  // and a row the palette selected by itself is scrolled into view.
  const rowValues = [
    ...recent.map((row) => (row.kind === 'session' ? ROW.session(row.record.appId) : row.kind === 'listed' ? ROW.session(row.listed.appId) : ROW.artifact(row.machine, row.artifactId))),
    ...typedGroups.flatMap((group) => group.entries.slice(0, RESULT_LIMIT).map((entry) => ROW.session(entry.appId))),
    ...artifactGroups.flatMap(({ machine, rows }) => rows.slice(0, RESULT_LIMIT).map((row) => ROW.artifact(machine, row.id))),
    ...groups.flatMap((group) => group.entries.map((entry) => ROW.session(entry.appId))),
    ...(scope === 'all'
      ? [
          ...entries.projects.slice(0, RESULT_LIMIT).map((project) => ROW.project(project.id)),
          ...entries.channels.slice(0, RESULT_LIMIT).map((entry) => ROW.channel(entry.project)),
          ...actions.map(ROW.action),
          ...(typed ? [ROW.library] : []),
        ]
      : []),
  ]; // the rows as the list below draws them, in its order
  const listKey = `${scope}\n${query}`;
  const [moved, setMoved] = useState(false);
  const [movedIn, setMovedIn] = useState(listKey);
  if (movedIn !== listKey) {
    setMovedIn(listKey); // a new text or scope: whatever was moved is forgotten
    setMoved(false);
  }
  const drawn = rowValues.includes(selected);
  if (moved && !drawn) setMoved(false); // the moved row went: the selection follows the first row again
  // A nonempty value outside the row namespace keeps cmdk from auto-selecting on item registration.
  const [detachment, setDetachment] = useState(0);
  const detached = scope === 'sessions' && movedIn === listKey && !!selected && !drawn;
  const value = detached ? `detached:${detachment}` : (scope === 'sessions' || moved) && drawn ? selected : (rowValues[0] ?? '');
  // the row the palette selected by itself is the selection held from now on (cmdk reports none for its controlled value)
  if (value !== selected) setSelected(value);
  const root = useRef<HTMLDivElement>(null);
  const acting = useRef(false); // the person's key or pointer is being handled (one task)
  const personActs = () => {
    acting.current = true;
    queueMicrotask(() => void (acting.current = false));
  };
  // cmdk reports a row only when it differs from the value it holds, which is `value`
  const onValueChange = (next: string) => {
    // On unmount cmdk can still select the first item internally. Reassert the controlled
    // value with a fresh key so it clears that highlight and the next arrow starts from none.
    if (detached && !acting.current) return setDetachment((n) => n + 1);
    if (acting.current) setMoved(true);
    setSelected(next);
  };
  const shown = useRef<{ key: string; value: string; offset: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const input = root.current?.querySelector('[cmdk-input]');
    if (!input) return;
    const row = [...root.current!.querySelectorAll('[cmdk-item]')].find((item) => item.getAttribute('data-value') === value);
    if (row?.id) input.setAttribute('aria-activedescendant', row.id);
    else input.removeAttribute('aria-activedescendant');
    const list = root.current!.querySelector<HTMLElement>('[cmdk-list]');
    if (!list) return;
    const before = shown.current;
    const held = (scope === 'sessions' || moved) && before?.key === listKey && before.value === value;
    if (!held) list.style.maxHeight = '';
    if (!row) { shown.current = null; return; }
    const offset = () => row.getBoundingClientRect().top + list.scrollTop;
    if (before?.value === value && before.key === listKey) {
      // cmdk keeps the id, not the position. Leave enough scroll range to absorb new rows above
      // the selection, but let the viewport grow as answers arrive below it.
      const delta = offset() - before.offset;
      if (held && (delta !== 0 || list.style.maxHeight)) {
        const scroll = list.scrollTop + delta;
        const room = Math.max(before.height, list.scrollHeight - scroll);
        list.style.maxHeight = '';
        if (list.clientHeight > room) list.style.maxHeight = `${room}px`;
        list.scrollTop = scroll;
      }
      shown.current = { key: listKey, value, offset: offset(), height: list.clientHeight };
      return;
    }
    // as cmdk brings its own selection into view: the group's heading too when the row is its first
    if (row.parentElement?.firstElementChild === row) row.closest('[cmdk-group]')?.querySelector('[cmdk-group-heading]')?.scrollIntoView({ block: 'nearest' });
    row.scrollIntoView({ block: 'nearest' });
    shown.current = { key: listKey, value, offset: offset(), height: list.clientHeight };
  });
  const close = () => usePalette.setState({ open: false });
  // one machine's sessions: hits of the Conversations scope, or the All scope's typed sessions (each of `of`'s groups)
  const drawGroupOf = (of: HitGroup[]) => (group: HitGroup) => (
    <Command.Group key={group.machine} heading={headingOf(group.machine, of)} data-search-machine={group.machine} className={GROUP}>
      {group.entries.slice(0, RESULT_LIMIT).map((entry) =>
        entry.kind === 'ended' ? (
          <EndedItem key={entry.appId} hit={entry.hit} onOpen={openSession} />
        ) : entry.kind === 'record' ? (
          <SessionItem key={entry.appId} record={entry.record} snippet={entry.snippet} project={entry.record.projectId ? (projects.get(entry.record.projectId) ?? null) : null} onOpen={openSession} />
        ) : (
          <ListedItem key={entry.appId} listed={entry.listed} snippet={entry.snippet} onOpen={openSession} />
        ),
      )}
    </Command.Group>
  );

  // Before a legacy hit has a place there is no session tab for its progress.
  // Stay in the palette so a new search, a second pick or Escape can cancel it.
  const cancelLocate = useRef<(() => void) | null>(null);
  const [message, setMessage] = useState<{ text: string; context: typeof live.context }>();
  const notice = message?.context === live.context ? message.text : '';
  const say = (text: string) => setMessage({ context: live.context, text });
  useLayoutEffect(() => () => cancelLocate.current?.(), [live.context]);
  const openSession = (appSessionId: AppSessionId, here: boolean) => {
    cancelLocate.current?.();
    const hit = groups.flatMap((group) => group.entries).find((entry) => entry.appId === appSessionId)?.hit;
    const machine = machineOf(appSessionId);
    if (hit?.ended) {
      if (hit.place) {
        close();
        openPlace({ machine, here, place: hit.place });
      } else if (hit.locate) {
        const locate = hit.locate;
        const failed = 'Couldn’t open this conversation.';
        let retry: ReturnType<typeof setTimeout>;
        const stop = () => {
          clearTimeout(retry);
          clearTimeout(deadline);
          cancelLocate.current = null;
        };
        const deadline = setTimeout(() => { stop(); say(failed); }, 10_000);
        cancelLocate.current = stop;
        say('Finding this message…');
        const find = async () => {
          const result = await ipc.invoke('session.search', { query, terminal: true, places: true, ended: true, locate }, { machine }).catch(() => null);
          if (cancelLocate.current !== stop) return;
          const answer = result?.ok ? result.value : null;
          const place = answer?.hits.find(row => row.ended && row.appSessionId === appSessionId)?.place;
          // The ownership inventory can expire while this hit is on screen.
          if (!place && answer?.ended === 'filling') {
            retry = setTimeout(() => void find(), 1000);
            return;
          }
          stop();
          if (!place) return say(answer?.ended === 'complete' && !answer.indexing && !answer.incomplete ? 'This message is no longer here.' : failed);
          close();
          openPlace({ machine, here, place });
        };
        void find();
      }
      return;
    }
    close();
    if (!openListed(appSessionId, { here })) useLayout.getState().openSession(appSessionId, { here });
    if (hit?.place) void goToPlace({ machine, tab: appSessionId, place: hit.place });
    else if (hit?.locate) void locatePlace(appSessionId, machine, query, hit.locate);
  };
  const reveal = (projectId: ProjectId) => {
    close();
    revealProject(projectId);
  };
  const openChannelTab = (project: string) => { // U11a M5
    close();
    openProjectChannel(project);
  };
  const openArtifact = (artifactId: string, machine: MachineRef) => { // U6b-5a M4 (decision 22)
    close();
    openPaletteArtifact(artifactId, machine);
  };
  const searchLibrary = () => { // U6b-5a M4: the Library's page on the text typed
    close();
    setLibraryView({ view: 'all', query: query.trim(), kind: null, spaceId: null, machine: null });
    openArtifacts();
  };
  // ⌘⏎ on a session opens it as a tab of the space shown, only while its row is drawn; cmdk leaves a key whose default is already taken.
  const onKeyDown = (event: KeyboardEvent) => {
    if (movesSelection(event)) personActs();
    if (detached && event.key === 'Enter') event.preventDefault();
    if (event.key !== 'Enter' || !event.metaKey || !value.startsWith('session:') || !rowValues.includes(value)) return;
    event.preventDefault();
    openSession(value.slice('session:'.length) as AppSessionId, true);
  };

  return (
    <Command ref={root} label="Command palette" shouldFilter={false} value={value} onValueChange={onValueChange} onKeyDown={onKeyDown} loop>
      <div className="relative">
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder={scope === 'sessions' ? PALETTE.placeholderConversations : PALETTE.placeholder}
          maxLength={1000}
          className="h-11 w-full border-b border-border bg-transparent pr-8 pl-3 text-ui text-fg outline-none placeholder:text-fg-faint"
        />
        {scope === 'sessions' && searching && <QuietSpinner key={query} label={PALETTE.searching} className="absolute top-1/2 right-3 -translate-y-1/2" />}
      </div>
      <div className="flex gap-1 border-b border-border px-2 py-1" aria-label="Search scope">
        {(['all', 'sessions'] as const).map((value) => <button key={value} type="button" aria-pressed={scope === value}
          onClick={() => usePalette.setState({ scope: value })}
          className={`rounded-sm px-2 py-1 text-ui-sm outline-accent focus-visible:outline-2 ${scope === value ? 'bg-bg-active text-fg' : 'text-fg-muted hover:bg-bg-hover'}`}>
          {value === 'all' ? 'All' : 'Conversations'}
        </button>)}
      </div>
      <Command.List
        // the pointer selects the row it moves over (cmdk, in the bubble after this): the person's move when the row changes
        onPointerDownCapture={(event) => {
          if ((event.target as Element).closest('[cmdk-item]')) hold({ search, recent });
        }}
        onPointerMoveCapture={(event) => {
          if ((event.target as Element).closest('[cmdk-item]')) setMoved(true);
          personActs();
        }}
        className="max-h-[min(420px,54vh)] overflow-y-auto p-1 [overflow-anchor:none]"
      >
        {/* only for an answered query: while one is out the spinner speaks, and an empty word would be a false negative */}
        {(!searching || search.words) && <Command.Empty className="p-3 text-ui-sm text-fg-muted">{search.words ? PALETTE.soFar : PALETTE.nothing}</Command.Empty>}
        {recent.length > 0 && (
          <Command.Group heading={PALETTE.recent} className={GROUP}>
            {recent.map((row) =>
              row.kind === 'listed' ? (
                <ListedItem key={row.listed.appId} listed={row.listed} snippet={null} project={listedFacts({ told }, index).projectName(row.listed)} recent onOpen={openSession} />
              ) : row.kind === 'session' ? (
                <SessionItem key={row.record.appId} record={row.record} project={row.record.projectId ? (projects.get(row.record.projectId) ?? null) : null} recent onOpen={openSession} />
              ) : (
                <ArtifactItem key={artifactKey(row.machine, row.artifactId)} row={row.row} machine={row.machine} onOpen={openArtifact} />
              ),
            )}
          </Command.Group>
        )}
        {typedGroups.map(drawGroupOf(typedGroups))}
        {artifactGroups.map(({ machine, rows }) => (
          <Command.Group key={machine} heading={artifactsHeading(machine)} data-artifact-machine={machine} className={GROUP}>
            {rows.slice(0, RESULT_LIMIT).map((row) => (
              <ArtifactItem key={row.id} row={row} machine={machine} onOpen={openArtifact} />
            ))}
          </Command.Group>
        ))}
        {groups.map(drawGroupOf(groups))}
        {scope === 'all' && entries.projects.length > 0 && (
          <Command.Group heading="Projects" className={GROUP}>
            {entries.projects.slice(0, RESULT_LIMIT).map((project) => (
              <Command.Item key={project.id} value={ROW.project(project.id)} onSelect={() => reveal(project.id)} className={ITEM}>
                <span className="truncate">{project.name}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        {scope === 'all' && entries.channels.length > 0 && (
          <Command.Group heading="Channels" className={GROUP}>
            {entries.channels.slice(0, RESULT_LIMIT).map((entry) => (
              <Command.Item key={entry.project} value={ROW.channel(entry.project)} onSelect={() => openChannelTab(entry.project)} className={ITEM}>
                <span data-channel-name className="truncate">{CHANNEL.title(entry.name)}</span>
                {entry.waiting > 0 && <span data-channel-count className="ml-auto shrink-0 text-ui-sm text-fg-muted">{CHANNEL.waitingCount(entry.waiting)}</span>}
              </Command.Item>
            ))}
          </Command.Group>
        )}
        {scope === 'all' && actions.length > 0 && (
          <Command.Group heading="Actions" className={GROUP}>
            {actions.map((id) => (
              <ActionItem key={id} id={id} onRun={run} />
            ))}
          </Command.Group>
        )}
        {scope === 'all' && typed && (
          <Command.Item value={ROW.library} onSelect={searchLibrary} className={ITEM}>
            <span className="truncate">{PALETTE.searchLibrary(query.trim())}</span>
          </Command.Item>
        )}
      </Command.List>
      {(scope === 'sessions'
        ? groups.some((g) => g.entries.length >= RESULT_LIMIT)
        : typed && (typedGroups.some((g) => g.entries.length > RESULT_LIMIT) || entries.projects.length > RESULT_LIMIT || entries.channels.length > RESULT_LIMIT || artifactGroups.some((g) => g.rows.length > RESULT_LIMIT))) && (
        <p className="m-0 px-3 py-2 text-ui-sm text-fg-muted">{PALETTE.firstShown(RESULT_LIMIT)}</p>
      )}
      {(notice || search.words) && <div role="status" className="max-h-[12vh] overflow-y-auto border-t border-border px-3 py-2 text-ui-sm text-fg-muted">{notice || search.words}</div>}
    </Command>
  );
}

function Snippet({ text }: { text: string }) {
  const query = usePalette((s) => s.query.trim());
  const line = conversationSnippet(text);
  const at = query ? line.toLowerCase().indexOf(query.toLowerCase()) : -1;
  return <span className="line-clamp-2 text-ui-sm text-fg-muted">{at < 0 ? line : (
    <>{line.slice(0, at)}<strong className="font-medium text-fg">{line.slice(at, at + query.length)}</strong>{line.slice(at + query.length)}</>
  )}</span>;
}

function EndedItem({ hit, onOpen }: { hit: SearchHit; onOpen(id: AppSessionId, here: boolean): void }) {
  const now = useNow();
  const last = Date.parse(hit.lastAt ?? '');
  return (
    <Command.Item value={ROW.session(hit.appSessionId)} onSelect={() => onOpen(hit.appSessionId, false)} className={`${ITEM} ${hit.snippet ? 'h-auto min-h-(--row-h) py-1.5' : ''}`}>
      <span className="w-4 shrink-0" />
      <span className="min-w-0 flex-1"><span className="block truncate">{hit.title || 'Earlier conversation'}</span>{hit.snippet && <Snippet text={hit.snippet} />}</span>
      <span className="ml-auto shrink-0 text-ui-sm text-fg-muted">Ended{Number.isFinite(last) && ` · ${formatAge(now - last)}`}</span>
    </Command.Item>
  );
}

function SessionItem({ record, project, snippet, recent = false, onOpen }: { snippet?: string | null; recent?: boolean; // in Recent, which no heading of a machine stands over
  record: SessionRecord; project: ProjectRecord | null; onOpen(id: AppSessionId, here: boolean): void }) {
  const now = useNow();
  const digest = useSessions((s) => digestOf(s, record.appId) ?? null);
  const away = useShownOffline(record.appId);
  const seenAt = useSessions((s) => selectSeenAt(s, record.appId)); // P5 O7 M10
  const listing = useSessions((s) => s.listed.get(record.appId)); // P5 O7 M10: a remote lane B record's state (`listedStateOf`)
  const pending = useAttention((s) => selectPendingOf(s, record.appId));
  const said = glyphFor(record, digest, pending, listing);
  return (
    <Command.Item value={ROW.session(record.appId)} onSelect={() => onOpen(record.appId, false)} className={`${ITEM} ${snippet ? "h-auto min-h-(--row-h) py-1.5" : ""}`}>
      <GlyphMark glyph={away ? outOfReach(said) : said} className="w-4 shrink-0" />
      <span className="min-w-0 flex-1"><span className="block truncate">{displayTitle(record)}</span>{snippet && <Snippet text={snippet} />}</span>
      {recent && <MachineChip address={record.appId} className="max-w-[30%] shrink!" />}
      {project && <span className="ml-auto max-w-[30%] shrink-0 truncate text-ui-sm text-fg-muted">{project.name}</span>}
      <span className="shrink-0 text-ui-sm text-fg-faint">{sessionAge(record, digest, now, seenAt, listing, away)}</span>
    </Command.Item>
  );
}

// P5 O7 M6: another machine's session the search found with no record, drawn from its listing as the sidebar's listed row
function ListedItem({ listed, snippet, project = null, recent = false, onOpen }: { listed: ListedSession; snippet: string | null; project?: string | null; recent?: boolean; onOpen(id: AppSessionId, here: boolean): void }) {
  const now = useNow();
  const glyph = useListedGlyph(listed);
  const digest = useSessions((s) => digestOf(s, listed.appId));
  const told = useSessions((s) => s.told.get(listed.appId));
  const away = useShownOffline(listed.appId);
  return (
    <Command.Item value={ROW.session(listed.appId)} onSelect={() => onOpen(listed.appId, false)} className={`${ITEM} ${snippet ? 'h-auto min-h-(--row-h) py-1.5' : ''}`}>
      <GlyphMark glyph={away ? outOfReach(glyph) : glyph} className="w-4 shrink-0" />
      <span className="min-w-0 flex-1"><span className="block truncate">{listedTitle(listed)}</span>{snippet && <Snippet text={snippet} />}</span>
      {recent && <MachineChip address={listed.appId} className="max-w-[30%] shrink!" />}
      {project !== null && <span className="ml-auto max-w-[30%] shrink-0 truncate text-ui-sm text-fg-muted">{project}</span>}
      <span className={`${project === null ? 'ml-auto ' : ''}shrink-0 text-ui-sm text-fg-faint`}>{listedAge(listed, digest, told, now, away)}</span>
    </Command.Item>
  );
}

function ActionItem({ id, onRun }: { id: ActionId; onRun(id: ActionId): void }) {
  const overrides = useSettings((s) => s.state?.settings.keymap);
  const chord = effectiveChord(id, overrides ?? {});
  return (
    <Command.Item value={ROW.action(id)} onSelect={() => onRun(id)} className={ITEM}>
      <span className="truncate">{ACTIONS[id].title}</span>
      {chord && <kbd className="ml-auto shrink-0 font-ui text-ui-sm text-fg-muted">{formatChord(chord)}</kbd>}
    </Command.Item>
  );
}

// U6b-5a M4: an artifact, in Recent or found by the text typed (with the passage the Library matched, as its rows show it).
function ArtifactItem({ row, machine, onOpen }: { row: LibraryRow; machine: MachineRef; onOpen(artifactId: string, machine: MachineRef): void }) {
  const now = useNow();
  return (
    <Command.Item value={ROW.artifact(machine, row.id)} onSelect={() => onOpen(row.id, machine)} className={`${ITEM} ${row.snippet ? 'h-auto min-h-(--row-h) py-1.5' : ''}`}>
      <KindIcon kind={row.kind} className="w-4 shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1"><span className="block truncate">{row.title}</span>{row.snippet && <span className="block truncate text-ui-sm text-fg-muted">{row.snippet}</span>}</span>
      <span className="ml-auto shrink-0 text-ui-sm text-fg-faint">{formatAge(now - row.lastEditedAt)}</span>
    </Command.Item>
  );
}

// U6b-5a M4 (decision 18; Interfaces §E): Recent's rows while `on`, from the window's opened list; each artifact's row is
// asked of its machine once per opening of the palette, and drawn once its answer names a row.
function useRecent(on: boolean): RecentRow[] {
  const opened = useVisits((s) => s.opened);
  const records = useSessions((s) => s.records);
  const digests = useSessions(rowDigests); // RW10 G3: another machine's among them
  const told = useSessions((s) => s.told);
  const listed = useSessions((s) => s.listed);
  const turnsSeen = useSessions((s) => s.turnsSeen);
  const [answered, setAnswered] = useState<ReadonlyMap<string, LibraryRow | null>>(() => new Map());
  const asked = useRef(new Set<string>());
  const live = useRef(true);
  const activity = (record: SessionRecord) => lastActivity(record, digests.get(record.appId), selectSeenAt({ listed, turnsSeen, told }, record.appId));
  const { rows, ask } = on ? recentRows({ opened, records, listed, activity, listedActivity: (far) => listedActivity(far, told.get(far.appId)), answered }) : { rows: [], ask: [] };
  const askKey = ask.map(({ machine, artifactId }) => artifactKey(machine, artifactId)).join('\n');
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  useEffect(() => {
    for (const key of askKey === '' ? [] : askKey.split('\n')) {
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      const slash = key.indexOf('/'); // a machine's ref holds no '/'
      const machine = key.slice(0, slash) as MachineRef;
      void ipc.invoke('library.get', { artifactId: key.slice(slash + 1) }, { machine }).then(
        (answer) => (answer.ok ? answer.value.row : null),
        () => null,
      ).then((row) => {
        if (live.current) setAnswered((before) => new Map(before).set(key, row));
      });
    }
  }, [askKey]);
  return rows;
}
