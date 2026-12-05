// What Fleet View's two kinds send, decided in one synchronous look (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// F3, F4, F5): which listed rows are sent as `session` records, which sent sessions are open, what is counted private,
// which channels the open sessions list, and the store's rule for a spawner. Pure: the reader (reader.ts) hands it the
// rows it read and the endpoint's records as they are in its step, and nothing else decides any of it.
import { createHash } from 'node:crypto';
import { isMemberId, isStoreId, isStoreName, STORE_OWNERS_MAX, STORE_PRIVATE_MAX, type StorePrivate } from 'org-protocol';
import { fleetRow, type ChannelBody, type FleetRow } from '@shared/fleet/records';

/** What the endpoint holds of one session (`rl10.members`), as F4 reads it. */
export type HeldSession = {
  session: string;
  lane: 'A' | 'B';
  /** The record's access; undefined where the frame gave none. */
  access: string | undefined;
  /** The record's own owners: member ids, and `@machine`. */
  owners: readonly string[];
  project: string;
  /** The endpoint's join of a lane B session; null otherwise. */
  appSessionId: string | null;
  /** The declared channels the frame states (`memberChannels`). */
  channels: readonly string[];
  state: string;
  alias: string;
  title: string | null;
};

/** One session sent: its row as F3 carries it (the spawner not yet judged), what the endpoint holds, and its owners resolved. */
export type Sent = { row: FleetRow; held: HeldSession; owners: string[] };

export type Selection = {
  /** In the listing's order. */
  sent: Sent[];
  /** The thread ids of the open sessions (F4: sent, and owned by `@machine` by their own record). */
  openThreads: Set<string>;
  /** The channels an open session's row lists, in the listing's order, each once and each a store id. */
  channels: string[];
  /** The digest of what the channel records are made from: each open session's thread id and channels. */
  basis: string;
  private: StorePrivate[];
  /** Held sessions that would be sent and that no local row names yet. */
  unrowed: string[];
  /** Sent lane A sessions whose row lists other channels than the endpoint's record of them. */
  drifted: string[];
};

/**
 * The revision of what a record holds (F3, F4, F5: a field sent or withheld, a cut, here or in `cutChannel`). Both kinds'
 * stamps carry it, and `fleet-kept.json` names the revision its channel copies were kept under, so a daemon that synced
 * under another reads both kinds again at its first start, though no member, owner or head moved, and shows every kept
 * channel again (a copy keeps what its revision's cut kept). Raised with every such change. 2: the writer rule
 * (doperpowers #765).
 */
export const FLEET_PROJECTION = 2;
export const MACHINE = '@machine';
const ENDED: ReadonlySet<string> = new Set(['retired', 'gone']);

export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set([...a, ...b]).size === new Set(a).size;

/** Owners as authorization resolves them: a member id stands, `@machine` is the machine's owners; sorted, each once. */
export function resolveOwners(owners: readonly string[], machine: readonly string[]): string[] {
  const out = new Set<string>();
  for (const owner of owners) for (const id of owner === MACHINE ? machine : [owner]) if (isMemberId(id)) out.add(id);
  return [...out].sort();
}

/** Whether a session's record, as F4 reads it, would be sent: not private, and its owners resolve within the store's bound. */
const sendable = (held: HeldSession, owners: readonly string[]) => held.access !== 'private' && owners.length >= 1 && owners.length <= STORE_OWNERS_MAX;

/**
 * F4 and F3, from the rows read and the endpoint's records in one step. A row is sent where it is marked local, has not
 * ended, its session is held and not private, and its owners resolve to between one and `STORE_OWNERS_MAX`; a session
 * two local rows name takes the first not ended. A private session that has such a row is counted, by its owners.
 */
export function select(rows: readonly unknown[], held: ReadonlyMap<string, HeldSession>, machine: readonly string[]): Selection {
  const rowOf = new Map<string, FleetRow>();
  const writersOf = new Map<string, Writers>();
  const named = new Set<string>();
  for (const raw of rows) {
    const row = fleetRow(raw);
    if (row === null || (raw as { local?: unknown }).local !== true) continue;
    named.add(row.session);
    if (ENDED.has(row.state) || rowOf.has(row.session)) continue;
    rowOf.set(row.session, row);
    writersOf.set(row.session, writers(raw as Record<string, unknown>));
  }

  const sent: Sent[] = [];
  const privates = new Map<string, StorePrivate>();
  for (const [session, row] of rowOf) {
    const record = held.get(session);
    if (record === undefined || !isStoreName(session, 128) || !isStoreId(session)) continue;
    const owners = resolveOwners(record.owners, machine);
    if (record.access === 'private') {
      if (owners.length < 1 || owners.length > STORE_OWNERS_MAX) continue;
      const key = owners.join(',');
      const counted = privates.get(key) ?? { owners, count: 0, notices: [] };
      counted.count += 1;
      privates.set(key, counted);
      continue;
    }
    if (!sendable(record, owners)) continue;
    sent.push({ row, held: record, owners });
  }

  // F3: a spawner of this machine, and the writer of a field drawn from the thread, each counts only where it is sent in
  // this read and holds every owner of the record that names it
  const sentOwners = new Map(sent.map((s) => [s.row.session, s.owners]));
  const covers = (session: string | null, s: Sent) => session !== null && ((holds) => holds !== undefined && s.owners.every((owner) => holds.includes(owner)))(sentOwners.get(session));
  for (const s of sent) s.row = drawn(s.row, writersOf.get(s.row.session)!, (writer) => writer === s.row.session || covers(writer, s));
  for (const s of sent) {
    const origin = s.row.origin;
    if (origin === null || origin === undefined || typeof origin.spawnerSession !== 'string') continue;
    if (typeof s.row.by_machine === 'string') continue; // another machine's spawner: sminos's own rule is all there is
    if (covers(origin.spawnerSession, s)) continue;
    s.row = { ...s.row, origin: { ...origin, spawnerSession: null } };
  }

  const openThreads = new Set<string>();
  const channels: string[] = [];
  const basis: Array<[string, string[]]> = [];
  for (const s of sent) {
    if (!s.held.owners.includes(MACHINE)) continue;
    const listed = s.row.channels ?? [];
    if (typeof s.row.thread === 'string') openThreads.add(s.row.thread);
    basis.push([s.row.thread ?? '', [...listed].sort()]);
    for (const id of listed) if (isStoreId(id) && !channels.includes(id)) channels.push(id);
  }
  basis.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const unrowed: string[] = [];
  for (const record of held.values()) {
    if (named.has(record.session)) continue;
    if (sendable(record, resolveOwners(record.owners, machine))) unrowed.push(record.session);
  }
  const drifted = sent.filter((s) => s.held.lane === 'A' && !sameSet(s.row.channels ?? [], s.held.channels)).map((s) => s.row.session);

  const counted = [...privates.values()].sort((a, b) => b.count - a.count || (a.owners.join(',') < b.owners.join(',') ? -1 : 1)).slice(0, STORE_PRIVATE_MAX);
  return { sent, openThreads, channels, basis: digest(basis), private: counted, unrowed, drifted };
}

/** The sessions sminos names as the writers of a row's drawn fields (1.89.0, doperpowers #765): whole ids, else null. */
type Writers = { summary: string | null; charge: string | null; status: string | null };
const writers = (raw: Record<string, unknown>): Writers => {
  const of = (key: string) => (typeof raw[key] === 'string' && raw[key] !== '' ? (raw[key] as string) : null);
  return { summary: of('summary_session'), charge: of('charge_session'), status: of('status_session') };
};

/**
 * F3: what sminos may draw from a thread's other sessions (a refilled seat's predecessor, a session beside it or one that
 * was): `summary`, `charge` and `status`, each with its age. Each is sent only where `trusted` takes its writer, as sminos
 * 1.89.0 names it (doperpowers #765, merged as `4f74c5f8b`): the row's own session, or a session sent in the same read
 * whose owners cover this record's; otherwise it is null, a writer sminos names as null or does not name (a sminos below
 * 1.89.0) among it. A threaded row's `first_joined` (`first_join`, the earliest start among the thread's sessions), which
 * no writer names, is null; a row with no thread draws only on its own lineage. The writers themselves are not fields.
 */
function drawn(row: FleetRow, by: Writers, trusted: (writer: string | null) => boolean): FleetRow {
  const out: FleetRow = { ...row };
  if (!trusted(by.summary)) for (const field of ['summary', 'summary_age'] as const) if (field in out) out[field] = null;
  if (!trusted(by.charge)) for (const field of ['charge', 'charge_age'] as const) if (field in out) out[field] = null;
  if (!trusted(by.status) && 'status' in out) out.status = null;
  if (typeof out.thread === 'string' && 'first_joined' in out) out.first_joined = null;
  return out;
}

/** Every id at once: the cut a kept copy is made with, so that a thread's id is kept in it and cut again at each read. */
export const EVERY_THREAD: ReadonlySet<string> = { has: () => true } as unknown as ReadonlySet<string>;

/**
 * A kept copy (`cutChannel` with every thread kept) cut for the open threads of this read: the same as `cutChannel` of
 * what was shown, for `open` (F5: the cut is applied at every read, since which sessions are open can change with no
 * change of the channel).
 */
export function recut(copy: ChannelBody, open: ReadonlySet<string>): ChannelBody {
  const kept = (thread: string | null) => (thread !== null && open.has(thread) ? thread : null);
  const lead = copy.lead === null ? null : { ...copy.lead, thread: kept(copy.lead.thread), cut: copy.lead.cut || (copy.lead.thread !== null && kept(copy.lead.thread) === null) };
  return {
    ...copy,
    lead,
    pins: copy.pins.map((pin) => ({ ...pin })),
    requests: copy.requests.map((request) => ({ ...request, thread: kept(request.thread) })),
    hosts: copy.hosts.map((host) => ({ ...host, owner: kept(host.owner) })),
  };
}

/** The ages F3 holds steady, under sminos's names. */
export const AGES = ['state_age', 'charge_age', 'summary_age'] as const;
export type Ages = { read_at: string; state_age?: number | null; charge_age?: number | null; summary_age?: number | null };

/** A row less its ages: what a new row is compared with to be the one last sent. */
export function rowDigest(row: FleetRow, rest: unknown): string {
  const plain: Record<string, unknown> = { ...row };
  for (const age of AGES) delete plain[age];
  return digest([plain, rest]);
}

/**
 * F3's steadied ages: where the row is the one last sent in everything but its ages (`same`), and each moment an age
 * implies (`read_at` less it) is within `steadyMs` of the moment the last one implied, the last `read_at` and ages;
 * otherwise this read's.
 */
export function steady(row: FleetRow, readAt: string, last: Ages | undefined, same: boolean, steadyMs: number): Ages {
  const now: Ages = { read_at: readAt };
  for (const age of AGES) if (age in row) now[age] = row[age] ?? null;
  if (last === undefined || !same) return now;
  const at = Date.parse(readAt);
  const then = Date.parse(last.read_at);
  for (const age of AGES) {
    const a = now[age];
    const b = last[age];
    if (a === undefined || b === undefined || a === null || b === null) {
      if (a !== b) return now;
      continue;
    }
    if (Math.abs(at - a * 1000 - (then - b * 1000)) > steadyMs) return now;
  }
  return last;
}
