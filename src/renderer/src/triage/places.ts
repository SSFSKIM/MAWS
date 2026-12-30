// Where every session is listed, for every surface that lists sessions: the sidebar's two views, the Projects grid and
// a project's list (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "One rule decides the place"). One
// map, read from the stores as they are and kept until one of them changes, so what the surfaces count agrees and a row
// costs a lookup. Time moves a session too (a snooze's end, three quiet days): one timer waits for the earliest of them.
//
// Each session is placed again only when something it is placed by has changed, and a place that comes out the same is
// the same object, so a row draws again only for its own.
//
// Two steps (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "One rule still decides the place"): each session by
// its own facts, both ways, alone and as a member; then who leads whom, which reads the first and picks one of the two.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord, SessionDigest } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { inChatFolder } from '@shared/machine/chat-folder';
import type { MachineRef } from '@shared/machine/ref';
import { isTemporaryFolder } from '@shared/machine/temporary-folder';
import { coversOf, isScript, placeInputOf, placeOf, type Placed, type PlaceInput } from '@shared/triage/place';
import type { HeldState } from '@shared/triage/facts';
import type { Covers, Triage } from '@shared/triage/state';
import type { ReadableStore } from '../app/shown';
import { kinOf, useFleet, type FleetState } from '../fleet-page/store';
import { ipc } from '../ipc/client';
import { lastActivity, listedActivity } from '../sessions/activity';
import { isInBackground, listedRuns, listedStateOf, saysItWaits } from '../sessions/listed-state';
import { digestOf, toldOf } from '../sessions/told'; // RW10 G3
import { useAttention } from '../stores/attention';
import { isCheckout, machineOfRow, rowOfListed, rowOfRecord, selectOrgIndex, type OrgIndex, type RowKey } from '../stores/org-projects';
import { selectSeenAt, useSessions, type ListedSession, type SessionsState } from '../stores/sessions';
import { heldAs, useShownHolds, type Hold, type ShownState } from './shown';
import { triageOf, useTriage, type TriageState } from './store';
import { teamsOf, type Standing, type Teamed } from './teams';

/** A project as the lists treat it: `scratch`, one nobody added whose folder is gone or a temporary one; `removed`, taken out of MAWS. */
export type ProjectClass = 'listed' | 'scratch' | 'removed';

// What a session is grouped under: its project's row key; the chats with no project; a project's folder MAWS lists
// nothing of (`folder:`, a gone one's sessions have no project at all).
export const CHATS = 'chats';
export type GroupKey = RowKey | typeof CHATS | `folder:${string}`;
/** Whether the group is such a folder. A project's own key can begin `folder:` too, with its machine after it and never a path. */
export const isFolderGroup = (key: GroupKey): key is `folder:${string}` => key.startsWith('folder:/');

export interface Listing {
  id: AppSessionId;
  placed: Placed;
  running: boolean; // known to run a turn or background work
  unknown: boolean; // nothing here says whether anything of it runs
  activeAt: number;
  askedAt: number; // the person's newest prompt in it, 0 where none is known: what orders sessions at work
  group: GroupKey; // the project it is listed under: its own, or where the person put it
  home: GroupKey; // its own
  lead: AppSessionId | null; // whose team it is in; null, none's
  inAttention: boolean; // the Attention view lists it
  inProject: boolean; // its project's list does; false too for a session whose group is no project's list
  mine: boolean; // false: another person's, listed under a project whose People toggle is on
}

export interface Places {
  of: ReadonlyMap<AppSessionId, Listing>;
  changesAt: number | null; // the next moment time alone moves one of them
}

interface Stores {
  sessions: SessionsState;
  attention: { bySession: ReadonlyMap<AppSessionId, AttentionItem[]> };
  triage: TriageState;
  shown: ShownState;
  fleet: FleetState;
}

// ---- projects ---------------------------------------------------------------------------------------------------------

export interface Filing {
  index: OrgIndex;
  all: ReadonlySet<RowKey>; // every project's key that is not removed, the ones nobody added included
  classOf(key: RowKey): ProjectClass;
}

/** Whether a session can be put under it: a removed project's sessions stand under its name, but none is moved there. */
export const canStandIn = (filing: Filing, key: GroupKey): boolean => key === CHATS || isFolderGroup(key) || machineOfRow(key) !== null || filing.all.has(key);

const isScratch = (project: ProjectRecord, gone: ReadonlySet<ProjectId>): boolean => !isCheckout(project) && (gone.has(project.id) || isTemporaryFolder(project.directory));

function filingOf(sessions: SessionsState, gone: ReadonlySet<ProjectId>, local: MachineRef): Filing {
  const index = selectOrgIndex(sessions, local);
  const classes = new Map<RowKey, ProjectClass>();
  for (const [key, projects] of index.projects) {
    const kept = projects.filter((project) => !project.hidden);
    classes.set(key, kept.length === 0 ? (index.listed.has(key) ? 'listed' : 'removed') : kept.every((project) => isScratch(project, gone)) ? 'scratch' : 'listed');
  }
  const all = new Set([...classes].flatMap(([key, kind]) => (kind === 'removed' ? [] : [key])));
  for (const key of index.listed) all.add(key); // a registry project with no folder here
  return { index, all, classOf: (key) => classes.get(key) ?? 'listed' };
}

let filed: { projects: unknown; registry: unknown; gone: unknown; filing: Filing } | null = null;
/** The projects as the lists treat them, the same object until they or their folders change. */
export function selectFiling(sessions: SessionsState, gone: ReadonlySet<ProjectId>, local: MachineRef = ipc.localMachine): Filing {
  if (filed === null || filed.projects !== sessions.projects || filed.registry !== sessions.registry || filed.gone !== gone) filed = { projects: sessions.projects, registry: sessions.registry, gone, filing: filingOf(sessions, gone, local) };
  return filed.filing;
}

/** Where a record is filed: its group, and how that group is treated. */
function groupOfRecord({ index, all, classOf }: Filing, sessions: SessionsState, record: SessionRecord): { group: GroupKey; kind: ProjectClass | 'unknown' } {
  const key = rowOfRecord(index, sessions.projects, record, sessions.listed, all);
  const project = record.projectId === null ? undefined : sessions.projects.get(record.projectId);
  if (key === null) return { group: project === undefined ? `folder:${record.directory}` : index.keyOf(project), kind: 'removed' };
  if (machineOfRow(key) === null) return { group: key, kind: classOf(key) };
  if (inChatFolder(record.directory)) return { group: CHATS, kind: 'listed' };
  // Another machine's session with no project it told of goes by its machine; one here, by the folder it worked in
  return machineOf(record.appId) === index.local ? { group: `folder:${record.directory}`, kind: 'unknown' } : { group: key, kind: 'listed' };
}

function groupOfListing({ index, all, classOf }: Filing, listed: ListedSession): { group: GroupKey; kind: ProjectClass | 'unknown' } {
  const key = rowOfListed(index, listed, all);
  if (key === null) return { group: listed.orgKey!, kind: 'removed' };
  return { group: key, kind: machineOfRow(key) === null ? classOf(key) : 'listed' };
}

// ---- one session ------------------------------------------------------------------------------------------------------

const later = (...times: (string | null | undefined)[]): string | null => times.reduce<string | null>((a, b) => (b != null && (a === null || Date.parse(b) > Date.parse(a)) ? b : a), null);

/** Whether a turn or background work of the session's runs; null where nothing says. */
export function runs(state: Pick<SessionsState, 'digests' | 'listed' | 'engine'> & Partial<Pick<SessionsState, 'told'>>, record: SessionRecord): boolean | null {
  const digest = digestOf(state, record.appId);
  const word = listedStateOf(digest, state.listed.get(record.appId));
  if (word !== null) return word === 'busy' || word === 'waiting';
  switch (digest?.phase) {
    case 'starting':
    case 'working':
    case 'waiting':
      return true;
    case 'foreign':
    case undefined: {
      if (record.holder.kind !== 'terminal' && record.holder.kind !== 'background_job') return false;
      const held = record.held;
      return held === undefined || held.state === 'unknown' ? null : held.state !== 'idle';
    }
    default:
      return digest?.background !== undefined || (digest?.childAgents.active ?? 0) > 0 || (state.engine.get(record.appId)?.backgroundTasks.some((task) => !task.ambient) ?? false);
  }
}

// A listing that says it waits is one wait, from when this window first saw it say so until it says otherwise
const waitingSince = new Map<AppSessionId, string>();
const asItem = (listed: ListedSession, word: string | null = listed.state): { id: string; at: string }[] => {
  if (word !== 'waiting') {
    waitingSince.delete(listed.appId);
    return [];
  }
  if (!waitingSince.has(listed.appId)) waitingSince.set(listed.appId, listed.issued);
  const at = waitingSince.get(listed.appId)!;
  return [{ id: `listed:${at}`, at }];
};

const NO_ITEMS: readonly AttentionItem[] = [];

function inputOfRecord({ sessions, attention, triage, shown }: Stores, record: SessionRecord): PlaceInput {
  const id = record.appId;
  const hold = shown.holds.get(id);
  const digest = digestOf(sessions, id);
  const held = afterItsTurn(digest, record.held);
  const sources = {
    record: { ...record, ...(held && { held }), lastSeen: { at: later(record.lastSeen.at, ...leftHere(shown, id)) } },
    items: attention.bySession.get(id) ?? NO_ITEMS,
    running: runs(sessions, record),
    activeAt: finite(lastActivity(record, digest, selectSeenAt(sessions, id))),
    triage: triageOf(triage, id),
  };
  const read = placeInputOf(sources);
  // Another machine's session open in a tab here may have a record and no digest: its listing goes on saying that it waits
  const listed = sessions.listed.get(id);
  return asShown(listed === undefined ? read : withWait(read, listed, saysItWaits(digest, listed) ? 'waiting' : listedStateOf(digest, listed)), hold);
}

// A terminal's own status is one word, `busy`, for its turn and for the agents the turn left running. Its bridge knows
// the turn: with that over, what the session said is its answer, and is not held back while they run.
const afterItsTurn = (digest: SessionDigest | undefined, held: HeldState | undefined): HeldState | undefined => (isInBackground(digest) && held?.state === 'busy' ? { ...held, state: 'shell' } : held);
const leftHere = ({ left, holds }: ShownState, id: AppSessionId): (string | null | undefined)[] => {
  const hold = holds.get(id);
  return [left.get(id), hold?.leftAt == null ? null : new Date(hold.leftAt).toISOString()];
};
const withWait = (read: PlaceInput, listed: ListedSession, word: string | null): PlaceInput => {
  const said = asItem(listed, word);
  return read.waits.length > 0 || said.length === 0 ? read : { ...read, waits: said };
};
const asShown = (input: PlaceInput, hold: Hold | undefined): PlaceInput => {
  const kept = heldAs(hold, input.addressedAt);
  return kept === undefined ? input : { ...input, shown: kept };
};

// Another machine's session that is only listed here: its machine's attention feed and what the machine told of it (RW10 G3),
// placed by the rules of any other; where it told nothing, by the listing's own word and time.
function inputOfListing({ sessions, attention, triage, shown }: Stores, listed: ListedSession): PlaceInput {
  const id = listed.appId;
  const told = toldOf(sessions, id);
  const { person, held: said, reading } = told?.parts ?? { person: null, held: null, reading: null };
  const digest = digestOf(sessions, id);
  const held = afterItsTurn(digest, said ?? undefined);
  const untold = digest === undefined || digest.phase === 'foreign'; // of its turns
  const process = untold && held !== undefined && held.state !== 'unknown' ? held.state : null;
  const input = placeInputOf({
    record: { archived: false, pinned: false, unread: reading?.unread ?? false, lastSeen: { at: later(reading?.seenAt, ...leftHere(shown, id)) }, ...(person !== null && { person }), ...(held && { held }) },
    items: attention.bySession.get(id) ?? NO_ITEMS,
    running: process !== null ? process !== 'idle' : listedRuns(digest, listed),
    activeAt: finite(listedActivity(listed, sessions.told.get(id))),
    triage: triageOf(triage, id),
  });
  return asShown(withWait(input, listed, saysItWaits(digest, listed) || (untold && process === null) ? listed.state : null), shown.holds.get(id));
}
const finite = (at: number): number | null => (Number.isFinite(at) ? at : null);

const stores = (): Stores => ({ sessions: useSessions.getState(), attention: useAttention.getState(), triage: useTriage.getState(), shown: useShownHolds.getState(), fleet: useFleet.getState() });

/** The facts a session is placed by now; null for one this window does not know. */
export function inputOf(id: AppSessionId): PlaceInput | null {
  const at = stores();
  const record = at.sessions.records.get(id);
  const listed = at.sessions.listed.get(id);
  return record !== undefined ? inputOfRecord(at, record) : listed !== undefined ? inputOfListing(at, listed) : null;
}

/** What an act on the session, as it is drawn now, covers. */
export const coveredNow = (id: AppSessionId): Covers => {
  const input = inputOf(id);
  return input === null ? { waits: [], addressedAt: null, errorAt: null } : coversOf(input);
};

/** Whether a program's session waits for the person: a request of its own, or the reminder they asked for by snoozing it. */
const scriptWaits = ({ place, why }: Placed): boolean => place === 'attention' && (why === 'blocked' || why === 'reminder');

const puts = (triage: Triage | null, { place, quiet }: Placed): boolean => !quiet && (place === 'snoozed' || place === 'completed') && triage !== null;
/** Whether the session waits for the person, whatever its project: it is in the Attention view then. */
const waitsForThem = ({ place, why }: Placed): boolean => place === 'attention' && why !== 'addressed';

const scriptOf = (sessions: SessionsState, id: AppSessionId): boolean => toldOf(sessions, id)?.parts.person?.script === true;

interface Filed { group: GroupKey; kind: ProjectClass | 'unknown'; script: boolean; mine: boolean }
function listingOf(input: PlaceInput, now: number, { group, kind, script, mine }: Filed): Listing {
  const placed = placeOf(input, now);
  const put = puts(input.triage, placed);
  const known = placed.place !== 'none';
  return {
    id: '' as AppSessionId, placed, running: input.running === true, unknown: input.running === null, activeAt: input.activeAt ?? 0, askedAt: input.promptAt === null ? 0 : Date.parse(input.promptAt) || 0, group, home: group, lead: null, mine,
    // A scratch or a gone folder's sessions are the person's work as any are: only a project they removed keeps quiet, save
    // for what waits. What they put away is shown whatever its project, and a program's session only for its own waits.
    inAttention: known && mine && (put || (script ? scriptWaits(placed) : waitsForThem(placed) || kind !== 'removed')),
    inProject: known && kind !== 'removed' && kind !== 'unknown',
  };
}

// ---- every session ----------------------------------------------------------------------------------------------------

type Inputs = readonly unknown[];
// `alone` and `member`: the two ways its own facts place it; `listing`, the one its team makes of them
interface Kept { from: Inputs; alone: Listing; member: Listing; standing: Standing; listing: Listing; changesAt: number | null }
const unchanged = (a: Inputs, b: Inputs): boolean => a.length === b.length && a.every((value, at) => value === b[at]);
/** Whether they say the same of a session. */
export const samePlace = (a: Listing, b: Listing): boolean =>
  a.running === b.running && a.unknown === b.unknown && a.activeAt === b.activeAt && a.askedAt === b.askedAt && a.group === b.group && a.home === b.home && a.lead === b.lead && a.inAttention === b.inAttention && a.inProject === b.inProject && a.mine === b.mine &&
  (Object.keys(a.placed) as (keyof Placed)[]).every((key) => a.placed[key] === b.placed[key]);

/** The maps that a session's facts are read from, each by session. */
type Facts = readonly ReadonlyMap<AppSessionId, unknown>[];
const factsOf = ({ sessions, attention, triage, shown }: Stores): Facts => [sessions.records, sessions.digests, sessions.listed, sessions.engine, sessions.turnsSeen, sessions.told, attention.bySession, triage.entries, triage.acting, shown.holds, shown.left];

const kept = new Map<AppSessionId, Kept>(); // every session of `memo`'s places, with what each was placed by
let teams: { of: ReadonlyMap<AppSessionId, Teamed>; from: Inputs } = { of: new Map(), from: [] };
let memo: { filing: Filing; facts: Facts; kin: Inputs; now: number; places: Places } | null = null;
let clock = Date.now(); // moved by the timer, so a read between two changes answers the same

// Terminals write several times a second, each time about one session: the others are passed over by a look into the maps
// that were written
const sooner = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b));
const sameStanding = (a: Standing, b: Standing): boolean => a.group === b.group && a.leads === b.leads && a.joins === b.joins;

/** Its place in its team, or where the person put it; the same object while it says the same. */
function settled(entry: Pick<Kept, 'alone' | 'member'>, teamed: Teamed | undefined, was: Listing | undefined): Listing {
  const { alone, member } = entry;
  const next = teamed === undefined ? alone : { ...(teamed.lead === null ? alone : member), lead: teamed.lead, group: teamed.block, inProject: alone.inProject || (teamed.block !== alone.home && alone.placed.place !== 'none') };
  return was !== undefined && samePlace(was, next) ? was : next;
}

const kinFrom = ({ fleet }: Stores): Inputs => [fleet.known, fleet.sessions, fleet.heirs, fleet.stands];

function derive(at: Stores, filing: Filing, facts: Facts, kin: Inputs, now: number): Places {
  const { sessions, attention, triage, shown } = at;
  const written = memo === null || memo.filing !== filing ? null : facts.flatMap((map, n) => (map === memo!.facts[n] ? [] : [[memo!.facts[n]!, map] as const]));
  const stands = (id: AppSessionId): boolean => written !== null && written.every(([was, is]) => was.get(id) === is.get(id));
  const was: ReadonlyMap<AppSessionId, Listing> = memo?.places.of ?? new Map();
  let count = 0;
  let changed = memo === null;
  let changesAt: number | null = null;
  let restood = memo === null || memo.filing !== filing || !unchanged(teams.from, kin); // who leads whom may differ
  const moved = new Set<AppSessionId>();
  const put = (id: AppSessionId, from: () => Inputs, make: () => [PlaceInput, Filed]) => {
    count += 1;
    let entry = kept.get(id);
    const due = entry?.changesAt ?? null;
    const overdue = due !== null && due <= now;
    if (entry === undefined || overdue || !stands(id)) {
      const inputs = from();
      if (entry === undefined || overdue || !unchanged(entry.from, inputs)) {
        const [input, filed] = make();
        const alone = { ...listingOf(input, now, filed), id };
        const member = { ...listingOf({ ...input, member: true }, now, filed), id };
        const drawn = alone.mine && alone.inAttention && alone.inProject && !filed.script;
        const { place } = alone.placed;
        // One of a loose folder joins too: put in a team by hand, it is in it
        const standing: Standing = { group: alone.home, joins: alone.mine && place !== 'none' && filed.kind !== 'removed' && !filed.script, leads: drawn && (place === 'attention' || place === 'working') };
        restood ||= entry === undefined || !sameStanding(entry.standing, standing);
        entry = { from: inputs, alone, member, standing, listing: entry?.listing ?? alone, changesAt: sooner(alone.placed.changesAt, member.placed.changesAt) };
        kept.set(id, entry);
        moved.add(id);
      }
    }
    changesAt = sooner(changesAt, entry.changesAt);
  };
  const about = (id: AppSessionId): Inputs => [filing, attention.bySession.get(id), triage.acting.get(id), triage.entries.get(id), sessions.listed.get(id), sessions.told.get(id), shown.holds.get(id), shown.left.get(id)];
  for (const [id, record] of sessions.records) {
    if (record.archived) continue;
    put(id, () => [...about(id), record, sessions.digests.get(id), sessions.engine.get(id)?.backgroundTasks, sessions.turnsSeen.get(id)], () =>
      [inputOfRecord(at, record), { ...groupOfRecord(filing, sessions, record), script: isScript(record), mine: sessions.listed.get(id)?.mine !== false }]);
  }
  for (const [id, listed] of sessions.listed) {
    if (sessions.records.has(id)) continue; // the record is listed in its place
    put(id, () => about(id), () => [inputOfListing(at, listed), { ...groupOfListing(filing, listed), script: scriptOf(sessions, id), mine: listed.mine }]);
  }
  if (kept.size > count) {
    changed = restood = true;
    for (const id of [...kept.keys()]) {
      const record = sessions.records.get(id);
      if (record === undefined ? !sessions.listed.has(id) : record.archived) kept.delete(id);
    }
  }
  if (restood) {
    teams = { from: kin, of: teamsOf(new Map([...kept].map(([id, { standing }]) => [id, standing])), { ...kinOf(at.fleet), isBlock: (key) => canStandIn(filing, key) }) };
  }
  for (const id of restood ? kept.keys() : moved) {
    const entry = kept.get(id)!;
    const listing = settled(entry, teams.of.get(id), was.get(id));
    changed ||= listing !== was.get(id);
    entry.listing = listing;
  }
  if (!changed) return memo!.places.changesAt === changesAt ? memo!.places : { of: memo!.places.of, changesAt };
  return { of: new Map([...kept].map(([id, { listing }]) => [id, listing])), changesAt };
}

function read(): Places {
  const at = stores();
  const filing = selectFiling(at.sessions, at.triage.gone);
  const facts = factsOf(at);
  const kin = kinFrom(at);
  const same = memo !== null && memo.filing === filing && unchanged(memo.facts, facts) && unchanged(memo.kin, kin);
  if (same && memo!.now === clock) return memo!.places;
  if (!same) clock = Date.now();
  memo = { filing, facts, kin, now: clock, places: derive(at, filing, facts, kin, clock) };
  return memo.places;
}

const listeners = new Set<() => void>();
let offs: (() => void)[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const LONGEST_TIMER = 2 ** 31 - 1;

function schedule(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const { changesAt } = read();
  if (changesAt === null || listeners.size === 0) return;
  timer = setTimeout(() => {
    clock = Math.max(Date.now(), clock + 1);
    told();
  }, Math.min(LONGEST_TIMER, Math.max(0, changesAt - Date.now()) + 1));
}
function told(): void {
  schedule();
  for (const listener of [...listeners]) listener();
}
// A sleeping Mac runs no timer: the window coming back reads the time again
const woke = () => {
  const due = memo?.places.changesAt ?? null;
  if (due !== null && due <= Date.now()) {
    clock = Date.now();
    told();
  }
};

/** Every session's place, as a store: what a surface reads with `useStore`, `useWhileShown` or `usePlaces`. */
export const placesStore: ReadableStore<Places> = {
  getState: read,
  subscribe(listener) {
    listeners.add(listener);
    if (listeners.size === 1) {
      let last = read();
      const heard = () => {
        const places = read();
        if (places === last) return;
        last = places;
        told();
      };
      offs = [useSessions.subscribe(heard), useAttention.subscribe(heard), useTriage.subscribe(heard), useShownHolds.subscribe(heard), useFleet.subscribe(heard)];
      document.addEventListener('visibilitychange', woke);
      window.addEventListener('focus', woke);
      offs.push(() => document.removeEventListener('visibilitychange', woke), () => window.removeEventListener('focus', woke));
      schedule();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      for (const off of offs) off();
      offs = [];
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
  },
};

/** Tests only: what was derived before is forgotten, and the clock read again. */
export function resetPlaces(): void {
  kept.clear();
  memo = null;
  teams = { of: new Map(), from: [] };
  waitingSince.clear();
  clock = Date.now();
}
