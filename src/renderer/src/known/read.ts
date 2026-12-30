// The sessions MAWS knows, found by the names other sessions write (`@planner`, `@acme/planner`, `@1a2b3c4d`,
// `@acme/<uuid>.<agent>`), and how each stands now. One index serves every reader: it is made again only when a record, a
// listing or a project changed, a session's facts only when something they are read from did, and what comes out the same
// is the same object. A name that matches no session, or several, is nobody's: a wrong link misleads.
//
// Nothing here or in ./hooks.ts imports the app's IPC or layout, so the transcript's rows can use both in the desk's page
// too, where the stores are empty and every name is unknown.
import { isActionable } from '@shared/attention/kinds';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord, SessionDigest } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { heldWaits } from '@shared/triage/facts';
import type { ReadableStore } from '../app/shown';
import { waitingItem } from '../attention/derive';
import { IN_BACKGROUND } from '../attention/glyph';
import { isInBackground, isWorking, listedStateOf } from '../sessions/listed-state';
import { displayTitle, listedTitle } from '../sessions/title';
import { selectPendingOf, useAttention, type AttentionState } from '../stores/attention';
import { useMachines, type MachinesStore } from '../stores/machines';
import { orgIndex, type OrgIndex, type RowKey } from '../stores/org-projects';
import type { OrgProjects } from '../stores/registry';
import { sameValue } from '../stores/same';
import { useSessions, type ListedSession, type SessionsState } from '../stores/sessions';
import { heldWords, requestWords } from '../triage/copy';

export type KnownState = 'working' | 'needs' | 'idle' | 'off' | 'unknown';
export interface KnownSession {
  key: string;
  name: string;
  project: string | null;
  machine: string | null; // null: this Mac
  state: KnownState;
  doing: string | null;
}
export interface KnownMachine {
  name: string;
  here: boolean;
  online: boolean;
  since: string | null; // when it was last seen, while it is offline
  working: number | null; // null while MAWS cannot tell
  open: number | null;
}

// ---- the index ---------------------------------------------------------------------------------------------------------

/** A project as an address may name it: its row key, its sminos id, or a name of it. */
interface KnownProject {
  key: string;
  name: string | null;
  handles: readonly string[]; // lower case
}

/** What of a session an address can name. */
export interface KnownEntry {
  key: AppSessionId;
  machine: MachineRef | null;
  title: string;
  alias: string | null; // the title where it can be a name: never a first prompt standing in for one
  ids: readonly string[]; // its own and its conversation's, as bare hex
  former: readonly string[]; // the conversation's earlier ones
  parent: string | null; // the session it was forked from
  project: KnownProject | null;
}

export interface KnownIndex {
  entries: ReadonlyMap<string, KnownEntry>;
  byName: ReadonlyMap<string, readonly KnownEntry[]>;
  byId: ReadonlyMap<string, readonly KnownEntry[]>;
  byShort: ReadonlyMap<string, ReadonlySet<string>>; // an id's first eight digits to the ids that open so
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const hexOf = (id: string): string => id.replaceAll('-', '').toLowerCase();
const hexIds = (ids: readonly (string | null)[]): string[] => [...new Set(ids.filter((id): id is string => id !== null && UUID.test(id)).map(hexOf))];
const nameOf = (text: string): string => text.trim().replace(/\s+/g, ' ');
const bare = (id: string): string => (isAddress(id) ? bareOf(id) : id);
const machineIn = (id: string): MachineRef | null => (isAddress(id) ? machineOf(id) : null);

function add<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const held = map.get(key);
  if (held === undefined) map.set(key, [value]);
  else held.push(value);
}

export function indexEntries(all: Iterable<KnownEntry>): KnownIndex {
  const entries = new Map<string, KnownEntry>();
  const byName = new Map<string, KnownEntry[]>();
  const byId = new Map<string, KnownEntry[]>();
  for (const entry of all) {
    entries.set(entry.key, entry);
    if (entry.alias !== null) add(byName, entry.alias, entry);
    for (const id of entry.ids) add(byId, id, entry);
  }
  // An id one session holds now is that one's, whoever held it before
  const former = new Map<string, KnownEntry[]>();
  for (const entry of entries.values()) for (const id of entry.former) if (!byId.has(id)) add(former, id, entry);
  for (const [id, held] of former) byId.set(id, held);
  const byShort = new Map<string, Set<string>>();
  for (const id of byId.keys()) {
    const short = id.slice(0, 8);
    byShort.set(short, (byShort.get(short) ?? new Set<string>()).add(id));
  }
  return { entries, byName, byId, byShort };
}

// ---- the matcher -------------------------------------------------------------------------------------------------------

const ID_PART = /^([0-9a-f]{8}[0-9a-f-]*)(?:\.[\w-]+)?$/i; // a uuid or its first digits, and perhaps an agent of it
const NAMED_ID = /^.*#([0-9a-f]{8,})$/i; // sminos's `name#short`
const QUOTED = /^(?:(.*)\/)?"(.*)"$/;
const NO_SESSION = new Set(['all', 'here', 'org', 'you', 'main', 'parent']); // whom a message goes to, and no session's name

const inProject = (entry: KnownEntry, project: string): boolean => entry.project !== null && (entry.project.key === project || entry.project.handles.includes(project.toLowerCase()));

/** The one session of `found`, or the one of them in `project`; null for none or several. */
function one(found: readonly KnownEntry[], project: string | null): string | null {
  const keys = new Set(found.map((entry) => entry.key));
  if (keys.size === 1) return found[0]!.key;
  if (keys.size === 0 || project === null) return null;
  return one(found.filter((entry) => inProject(entry, project)), null);
}

function withId(index: KnownIndex, id: string, project: string | null): string | null {
  const hex = hexOf(id);
  const ids = [...(index.byShort.get(hex.slice(0, 8)) ?? [])].filter((held) => held.startsWith(hex));
  return one(ids.flatMap((held) => index.byId.get(held) ?? []), project);
}

/**
 * The session `address` names, by its key; null for none, or for more than one. `project` is the project of whoever
 * wrote it (its row key, its sminos id or its name): a name with no project of its own is that project's session first.
 */
export function resolveKnown(index: KnownIndex, address: string, project: string | null): string | null {
  const text = address.trim().replace(/^@/, '');
  if (index.entries.has(text)) return text; // MAWS's own address of it
  const quoted = QUOTED.exec(text);
  const slash = text.lastIndexOf('/');
  const within = quoted !== null ? (quoted[1] ?? null) : slash < 0 ? null : text.slice(0, slash);
  const rest = quoted !== null ? quoted[2]! : text.slice(slash + 1);
  const id = quoted !== null ? null : (ID_PART.exec(rest)?.[1] ?? NAMED_ID.exec(rest)?.[1] ?? null);
  // An id is one session's wherever it is; a project beside it only tells two copies of the conversation apart
  const identified = id === null ? null : withId(index, id, within ?? project);
  if (identified !== null) return identified;
  const name = nameOf(rest);
  if (name === '' || (quoted === null && NO_SESSION.has(name))) return null;
  const named = index.byName.get(name) ?? [];
  // A fork takes its parent's title along, and not its address
  const found = named.filter((entry) => !named.some((other) => other.key === entry.parent));
  return within === null ? one(found, project) : one(found.filter((entry) => inProject(entry, within)), null);
}

// ---- from the stores ---------------------------------------------------------------------------------------------------

type Rows = Pick<SessionsState, 'records' | 'digests' | 'listed' | 'projects' | 'registry' | 'listedMachines' | 'loaded'>;

/** Everything a name's facts are read from, as it stood at one moment: one object until something of it changes. */
export interface Known {
  rows: Rows;
  bySession: AttentionState['bySession'];
  machines: MachinesStore['machines'];
  machinesLoaded: MachinesStore['loaded'];
  index: KnownIndex;
}

const localOf = (machines: Known['machines']): MachineRef | null => [...machines.values()].find((machine) => machine.local)?.ref ?? null;

// The projects as addresses name them. Its own index: `selectOrgIndex` keeps one per caller's machine, which this
// file learns from the roster and so later than the rest of the app.
interface Projects {
  from: { projects: ReadonlyMap<ProjectId, ProjectRecord>; registry: OrgProjects; local: MachineRef | null };
  orgs: OrgIndex;
  byKey: Map<string, KnownProject>;
}
let projectsMemo: Projects | null = null;
function projectsOf(rows: Rows, local: MachineRef | null): Projects {
  const held = projectsMemo?.from;
  if (projectsMemo === null || held?.projects !== rows.projects || held.registry !== rows.registry || held.local !== local) {
    projectsMemo = { from: { projects: rows.projects, registry: rows.registry, local }, orgs: orgIndex(rows.projects.values(), local ?? ('' as MachineRef), rows.registry), byKey: new Map() };
  }
  return projectsMemo;
}

function projectAt({ orgs, byKey }: Projects, key: RowKey, id: string | null): KnownProject {
  const asked = `${key}\n${id ?? ''}`;
  const held = byKey.get(asked);
  if (held !== undefined) return held;
  const org = orgs.orgs.get(key);
  const names = [org?.name, org?.registry?.name, org?.smnsId, id, ...(orgs.projects.get(key) ?? []).flatMap((project) => [project.name, project.org?.name])];
  const made: KnownProject = { key, name: org?.name ?? null, handles: [...new Set(names.filter((name): name is string => name != null && name !== '').map((name) => name.toLowerCase()))] };
  byKey.set(asked, made);
  return made;
}

// Another machine's session is filed where its listing is, as its row in the sidebar (`rowOfRecord`)
function projectOf(rows: Rows, projects: Projects, id: AppSessionId): KnownProject | null {
  const { local } = projects.from;
  const listed = rows.listed.get(id);
  const projectId = rows.records.get(id)?.projectId ?? null;
  const project = projectId === null ? undefined : rows.projects.get(projectId);
  if (listed?.orgKey != null && (project === undefined || machineIn(id) !== local)) return projectAt(projects, listed.orgKey, listed.project);
  if (project !== undefined) return projectAt(projects, projects.orgs.keyOf(project), null);
  return listed?.project == null ? null : { key: listed.project, name: null, handles: [listed.project.toLowerCase()] };
}

const entryOfRecord = (record: SessionRecord, project: KnownProject | null): KnownEntry => ({
  key: record.appId,
  machine: machineIn(record.appId),
  title: displayTitle(record),
  alias: record.title.source === 'none' ? null : nameOf(record.title.text) || null,
  ids: hexIds([bare(record.appId), record.engineSessionId]),
  former: hexIds(record.continuedFrom ?? []),
  parent: record.lineage?.parentAppSessionId ?? null,
  project,
});
const entryOfListing = (listed: ListedSession, project: KnownProject | null): KnownEntry => ({
  key: listed.appId,
  machine: listed.machine,
  title: listedTitle(listed),
  alias: nameOf(listed.title) || null,
  ids: hexIds([listed.session]),
  former: [],
  parent: null,
  project,
});

type Inputs = readonly unknown[];
const unchanged = (a: Inputs, b: Inputs): boolean => a.length === b.length && a.every((value, at) => value === b[at]);

let entriesKept = new Map<AppSessionId, { from: Inputs; entry: KnownEntry }>();
let indexMemo: { from: Inputs; index: KnownIndex } | null = null;

function indexOf(rows: Rows, local: MachineRef | null): KnownIndex {
  const projects = projectsOf(rows, local);
  const from: Inputs = [rows.records, rows.listed, projects];
  if (indexMemo !== null && unchanged(indexMemo.from, from)) return indexMemo.index;
  const next: typeof entriesKept = new Map();
  const put = (id: AppSessionId, source: SessionRecord | ListedSession, make: (project: KnownProject | null) => KnownEntry) => {
    const inputs: Inputs = [source, rows.listed.get(id), projects];
    const was = entriesKept.get(id);
    if (was !== undefined && unchanged(was.from, inputs)) return void next.set(id, was);
    const entry = make(projectOf(rows, projects, id));
    next.set(id, { from: inputs, entry: was !== undefined && sameValue(was.entry, entry) ? was.entry : entry });
  };
  const conversations = new Set<string>(); // other machines' records, by the address a terminal's listing of them has
  for (const [id, record] of rows.records) {
    put(id, record, (project) => entryOfRecord(record, project));
    const machine = machineIn(id);
    if (machine !== null && machine !== local && record.engineSessionId !== null) conversations.add(`${machine}/${record.engineSessionId}`);
  }
  for (const [id, listed] of rows.listed) if (!rows.records.has(id) && !conversations.has(id)) put(id, listed, (project) => entryOfListing(listed, project));
  const same = indexMemo !== null && next.size === entriesKept.size && [...next].every(([id, { entry }]) => entriesKept.get(id)?.entry === entry);
  entriesKept = next;
  indexMemo = { from, index: same ? indexMemo!.index : indexEntries([...next.values()].map(({ entry }) => entry)) };
  return indexMemo.index;
}

// ---- how a session stands ----------------------------------------------------------------------------------------------

// sminos's word for a session of another machine
function stateOfWord(word: string): KnownState {
  switch (word) {
    case 'busy':
      return 'working';
    case 'waiting':
      return 'needs';
    case 'idle':
      return 'idle';
    case 'stopped':
    case 'done':
    case 'failed':
    case 'retired':
    case 'gone':
    case 'vacant':
      return 'off';
    default:
      return 'unknown';
  }
}

interface Standing {
  record: SessionRecord | undefined;
  digest: SessionDigest | undefined;
  listed: ListedSession | undefined;
  pending: AttentionItem[];
  digested: boolean; // its machine sends MAWS a digest of each session it has run
}

const firstLine = (words: string | null | undefined): string | null => words?.trim().split('\n', 1)[0]!.trim() || null;

/** The state, and what it does or waits for, by the readings the sidebar's rows and cards take (`glyphFor`, `runs`). */
export function standingOf({ record, digest, listed, pending, digested }: Standing): Pick<KnownSession, 'state' | 'doing'> {
  const asked = waitingItem(pending.filter(isActionable))?.oldest;
  if (asked !== undefined) return { state: 'needs', doing: firstLine(requestWords(asked)) };
  if (isWorking(digest, listed)) return { state: 'working', doing: firstLine(digest?.activity) ?? (isInBackground(digest) ? IN_BACKGROUND : null) };
  const word = listedStateOf(digest, listed);
  if (word !== null) return { state: stateOfWord(word), doing: null };
  if (digest?.phase === 'waiting') return { state: 'needs', doing: null };
  const holder = record?.holder.kind;
  const elsewhere = holder === 'terminal' || holder === 'background_job';
  if (digest === undefined || digest.phase === 'foreign') {
    if (elsewhere) return heldStanding(record);
    if (listed !== undefined) return { state: stateOfWord(listed.state), doing: null };
    return { state: digest === undefined && digested ? 'off' : 'unknown', doing: null }; // no digest where there would be one: nothing runs it (`availabilityIn`)
  }
  // A digest rests at `idle` after its process went too: released to save memory, or read from the transcript alone
  const live = digest.released === undefined && digest.phase !== 'exited' && (digest.availability === 'usable' || digest.availability === 'starting' || digest.availability === 'foreign_held');
  return { state: live ? 'idle' : 'off', doing: null };
}

// A terminal or a background job with no bridge to it: the engine's own files say how its process stands
function heldStanding(record: SessionRecord | undefined): Pick<KnownSession, 'state' | 'doing'> {
  const held = record?.held;
  const state = held?.state ?? 'unknown';
  if (heldWaits(held)) return { state: 'needs', doing: firstLine(heldWords(held.what)) };
  return { state: state === 'unknown' || state === 'idle' ? state : 'working', doing: null };
}

const factsKept = new Map<string, { from: Inputs; facts: KnownSession }>();

/** The session at `key`, the same object until something shown of it changes. */
export function sessionAt(known: Known, key: string): KnownSession | null {
  const entry = known.index.entries.get(key);
  if (entry === undefined) return null;
  const id = entry.key;
  const { rows, machines } = known;
  const machine = entry.machine === null ? undefined : machines.get(entry.machine);
  const pending = selectPendingOf(known, id);
  const from: Inputs = [entry, rows.records.get(id), rows.digests.get(id), rows.listed.get(id), pending, machine, rows.listedMachines];
  const was = factsKept.get(key);
  if (was !== undefined && unchanged(was.from, from)) return was.facts;
  // With no link to its machine, what was last heard of it is not how it stands now
  const reached = machine === undefined || machine.local || machine.state === 'up';
  const digested = entry.machine === null || !rows.listedMachines.has(entry.machine);
  const standing: Pick<KnownSession, 'state' | 'doing'> = reached ? standingOf({ record: rows.records.get(id), digest: rows.digests.get(id), listed: rows.listed.get(id), pending, digested }) : { state: 'unknown', doing: null };
  const elsewhere = entry.machine !== null && (machine === undefined ? rows.listedMachines.has(entry.machine) : !machine.local);
  const facts: KnownSession = { key, name: entry.title, project: entry.project?.name ?? null, machine: elsewhere ? (machine?.name ?? entry.machine) : null, ...standing };
  const shown = was !== undefined && sameValue(was.facts, facts) ? was.facts : facts;
  factsKept.set(key, { from, facts: shown });
  return shown;
}

// An address is matched once per index, however many rows write it
const resolved = new WeakMap<KnownIndex, Map<string, string | null>>();
/** The session `address` names in the transcript of `from`. */
export function sessionNamed(known: Known, address: string | null, from: AppSessionId | null): KnownSession | null {
  if (address === null) return null;
  const project = from === null ? null : (projectKeyOf(known, from) ?? null);
  let matches = resolved.get(known.index);
  if (matches === undefined) resolved.set(known.index, (matches = new Map()));
  const asked = `${project ?? ''}\n${address}`;
  let key = matches.get(asked);
  if (key === undefined) matches.set(asked, (key = resolveKnown(known.index, address, project)));
  return key === null ? null : sessionAt(known, key);
}

// A remote SpawnThread says the terminal's whole address. It does not name an app session,
// a former conversation, or any copy of the same engine id on another machine.
export function spawnedKey(known: Known, target: string): AppSessionId | null {
  const key = target as AppSessionId;
  if (known.rows.listed.get(key)?.lane === 'A') return key;
  const machine = machineOf(target);
  if (!known.machines.get(machine)?.local) return null;
  const engine = bareOf(target);
  const found = known.index.byId.get(hexOf(engine))?.filter((entry) => entry.machine === machine && known.rows.records.get(entry.key)?.engineSessionId === engine);
  return found?.length === 1 ? found[0]!.key : null;
}

/** The row key of the project a session is in; null for none. */
export const projectKeyOf = (known: Known, id: AppSessionId): string | null => known.index.entries.get(id)?.project?.key ?? null;

// ---- machines ----------------------------------------------------------------------------------------------------------

/** The machine of that name, whatever its case, or of that ref; null for none or several. */
export function machineNamed(machines: Known['machines'], name: string): MachineState | null {
  const asked = name.trim().toLowerCase();
  const found = [...machines.values()].filter((machine) => machine.name.toLowerCase() === asked || machine.ref === name);
  return found.length === 1 ? found[0]! : null;
}

// Every machine's sessions, counted in one pass for each change however many machines are shown
const counted = new WeakMap<Known, Map<MachineRef, { working: number; open: number }>>();
function countsOf(known: Known): Map<MachineRef, { working: number; open: number }> {
  const held = counted.get(known);
  if (held !== undefined) return held;
  const counts = new Map<MachineRef, { working: number; open: number }>();
  for (const { key, machine } of known.index.entries.values()) {
    const state = machine === null ? 'off' : sessionAt(known, key)!.state;
    if (machine === null || state === 'off') continue;
    const at = counts.get(machine) ?? { working: 0, open: 0 };
    counts.set(machine, { working: at.working + (state === 'working' ? 1 : 0), open: at.open + 1 });
  }
  counted.set(known, counts);
  return counts;
}

const machinesKept = new Map<MachineRef, KnownMachine>();
export function machineAt(known: Known, name: string | null): KnownMachine | null {
  const machine = name === null ? null : machineNamed(known.machines, name);
  if (machine === null) return null;
  const { ref, local } = machine;
  const online = local || machine.state === 'up';
  const told = online && (local ? known.rows.loaded : known.rows.listedMachines.has(ref) || known.machinesLoaded.has(ref));
  const counts = told ? (countsOf(known).get(ref) ?? { working: 0, open: 0 }) : { working: null, open: null };
  // The registry's word outlives this run of the app; the link's own is when this run last had it
  const since = online ? null : (known.rows.registry.seen[ref] ?? (machine.state === 'down' ? machine.since : null));
  const facts: KnownMachine = { name: machine.name, here: local, online, since, ...counts };
  const was = machinesKept.get(ref);
  if (was !== undefined && sameValue(was, facts)) return was;
  machinesKept.set(ref, facts);
  return facts;
}

// ---- as a store --------------------------------------------------------------------------------------------------------

let memo: { from: Inputs; known: Known } | null = null;

export function readKnown(): Known {
  const rows = useSessions.getState();
  const { bySession } = useAttention.getState();
  const { machines, loaded: machinesLoaded } = useMachines.getState();
  const from: Inputs = [rows.records, rows.digests, rows.listed, rows.projects, rows.registry, rows.listedMachines, rows.loaded, bySession, machines, machinesLoaded];
  if (memo !== null && unchanged(memo.from, from)) return memo.known;
  const index = indexOf(rows, localOf(machines));
  if (index !== memo?.known.index) for (const key of factsKept.keys()) if (!index.entries.has(key)) factsKept.delete(key);
  memo = { from, known: { rows, bySession, machines, machinesLoaded, index } };
  return memo.known;
}

const listeners = new Set<() => void>();
let offs: (() => void)[] = [];

/** The stores are heard once for all the names on screen, and a change of nothing that names are read from tells none. */
export const knownStore: ReadableStore<Known> = {
  getState: readKnown,
  subscribe(listener) {
    listeners.add(listener);
    if (listeners.size === 1) {
      let last = readKnown();
      const heard = () => {
        const known = readKnown();
        if (known === last) return;
        last = known;
        for (const told of [...listeners]) told();
      };
      offs = [useSessions.subscribe(heard), useAttention.subscribe(heard), useMachines.subscribe(heard)];
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      for (const off of offs) off();
      offs = [];
    };
  },
};
