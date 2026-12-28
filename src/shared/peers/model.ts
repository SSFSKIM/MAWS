// Peers' model (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Interfaces): the fields Peers reads of a
// `sminos list --json` row, under sminos's own names, and what one reader may see of a session's peers once main has
// projected them (§3). A row is read openly: a field this model does not know is dropped, since a newer sminos adds
// fields, and a field it knows must be of its type, or the row is skipped. The machine's listing service keeps every
// field of a row it read for its in-process readers (`RawRow`, src/services/peers/service.ts); what crosses to main is
// the row cut to `SminosRow` (`cutRow`).
import * as z from 'zod';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress } from '@shared/machine/address';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';

/** The fields Peers reads of a `sminos list --json` row, under sminos's own names. */
export interface SminosRow {
  session: string; // the engine's session id; a row without one is skipped
  alias: string;
  former: string[]; // the ids it took over by a hand-off, newest first
  kind: string | null; // 'seat' | 'interactive' | 'bg'
  opened: string | null; // 'spawned' | 'human'
  thread: string | null; // set: a thread sminos wakes
  origin: { kind: string; spawnerSession?: string | null } | null;
  by_machine?: string | null; // S1: the spawner's machine, when it is not this row's; withheld with the session
  state: string; // busy | idle | waiting | stopped | gone | vacant | retired
  released?: boolean; // ticket 711
  machine: string; // sminos's name for it
  local: boolean;
  charge: string; // what it works on
  first_joined?: string; // S1
  seat: { created?: string } | null;
  // What the Fleet page reads beside them (docs/doperpowers/specs/2026-12-27-fleet-page-design.md). Each `_session` is the
  // session that wrote the word, a seat's predecessor among them: it is shown only where that one may be seen.
  channels?: string[]; // the channels it is in, by id; absent, in none or not said
  summary?: { doing: string; made: string; next: string };
  summary_at?: string; // when it was said, reckoned from its age as the listing was read, so it moves a little with each
  summary_session?: string;
  charge_session?: string;
}

export type PeerState = 'working' | 'idle' | 'waiting' | 'stopped' | 'ended';

/** A peer as one reader may see it. Every Peer has a target. */
export interface Peer {
  target: AppSessionId; // a local record's id, or the address of a listing held for the reader; its identity in a window
  machine: MachineRef;
  alias: string;
  worksOn: string;
  state: PeerState; // busy, idle, waiting, stopped; retired and gone are ended
  released: boolean;
  thread: boolean;
  local: boolean; // it runs on this Mac
  sameMachine: boolean; // it runs on the shown session's machine
  firstJoined: string | null; // `first_joined`, else `seat.created`
  spawned: number; // its own spawned sessions that have not ended and that this reader may see
}

export type Spawner = { kind: 'peer'; peer: Peer } | { kind: 'withheld' } | null;

export type PeersWhy = 'not-installed' | 'too-old' | 'failed' | 'timeout' | 'unreadable';

export type PeersRead =
  | { ok: true; revision: number; readAt: string; spawner: Spawner; spawned: Peer[] }
  | { ok: false; revision: number; why: PeersWhy | 'not-watching'; detail: string }; // not-watching: asked with no watch held, nothing read

// ---- the wire's shapes ----

const OriginSchema = z.strictObject({ kind: z.string(), spawnerSession: z.string().nullable().optional() });

/** A row cut to `SminosRow`, as `peers.listing` carries it: the shape `cutRow` makes, closed. */
export const SminosRowSchema = z.strictObject({
  session: z.string().min(1),
  alias: z.string(),
  former: z.array(z.string()),
  kind: z.string().nullable(),
  opened: z.string().nullable(),
  thread: z.string().nullable(),
  origin: OriginSchema.nullable(),
  by_machine: z.string().nullable().optional(),
  state: z.string(),
  released: z.boolean().optional(),
  machine: z.string(),
  local: z.boolean(),
  charge: z.string(),
  first_joined: z.string().optional(),
  seat: z.strictObject({ created: z.string().optional() }).nullable(),
  channels: z.array(z.string()).optional(),
  summary: z.strictObject({ doing: z.string(), made: z.string(), next: z.string() }).optional(),
  summary_at: z.string().optional(),
  summary_session: z.string().optional(),
  charge_session: z.string().optional(),
}) satisfies z.ZodType<SminosRow>;

export const PEERS_WHY = ['not-installed', 'too-old', 'failed', 'timeout', 'unreadable'] as const satisfies readonly PeersWhy[];
const WhySchema = z.enum(PEERS_WHY);

// A target is an address (`<ref>/<id>`) whatever machine it names: one answer carries peers of several machines, so the
// codec's lifting, which puts the one machine a command went to before every id, must not touch it. Opaque to the
// addressing walk (`z.custom`), and typed as the window's id.
const TargetSchema = z.custom<AppSessionId>((value) => typeof value === 'string' && isAddress(value), 'expected a session address');

export const PeerSchema = z.strictObject({
  target: TargetSchema,
  machine: MachineRefSchema,
  alias: z.string(),
  worksOn: z.string(),
  state: z.enum(['working', 'idle', 'waiting', 'stopped', 'ended']),
  released: z.boolean(),
  thread: z.boolean(),
  local: z.boolean(),
  sameMachine: z.boolean(),
  firstJoined: z.string().nullable(),
  spawned: z.number().int().min(0),
}) satisfies z.ZodType<Peer>;

export const SpawnerSchema = z
  .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('peer'), peer: PeerSchema }), z.strictObject({ kind: z.literal('withheld') })])
  .nullable() satisfies z.ZodType<Spawner>;

const Revision = z.number().int().min(0);
export const PeersReadSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), revision: Revision, readAt: z.string(), spawner: SpawnerSchema, spawned: z.array(PeerSchema) }),
  z.strictObject({ ok: z.literal(false), revision: Revision, why: z.enum([...PEERS_WHY, 'not-watching']), detail: z.string() }),
]) satisfies z.ZodType<PeersRead>;

/** The machine's listing as main is handed it (`peers.listing`, `peers.fresh`, `peers.history`): rows cut to `SminosRow`. */
export const ListingReadSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), readAt: z.string(), sminos: z.string(), rows: z.array(SminosRowSchema) }),
  z.strictObject({ ok: z.literal(false), why: WhySchema, detail: z.string() }),
]);
export type WireListingRead = z.infer<typeof ListingReadSchema>;

// ---- reading a printed row ----

const str = (value: unknown): value is string => typeof value === 'string';
const strOrNull = (value: unknown): value is string | null | undefined => value === undefined || value === null || typeof value === 'string';

/**
 * A row sminos printed, cut to `SminosRow`; null when it is no peer's (no `session`: a vacant seat) or a field Peers
 * reads is not of its type. `charge` and `alias` read as empty where sminos printed none; `seat` keeps `created` alone. A
 * field only the Fleet page reads is left out where it is not of its type.
 */
export function cutRow(raw: unknown): SminosRow | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!str(r.session) || r.session === '' || !str(r.machine) || typeof r.local !== 'boolean' || !str(r.state)) return null;
  if (!strOrNull(r.alias) || !strOrNull(r.kind) || !strOrNull(r.opened) || !strOrNull(r.thread) || !strOrNull(r.charge) || !strOrNull(r.by_machine) || !strOrNull(r.first_joined)) return null;
  if (r.former !== undefined && r.former !== null && !(Array.isArray(r.former) && r.former.every(str))) return null;
  if (r.released !== undefined && r.released !== null && typeof r.released !== 'boolean') return null;
  let origin: SminosRow['origin'] = null;
  if (r.origin !== undefined && r.origin !== null) {
    if (typeof r.origin !== 'object' || Array.isArray(r.origin)) return null;
    const o = r.origin as Record<string, unknown>;
    if (!str(o.kind) || !strOrNull(o.spawnerSession)) return null;
    origin = { kind: o.kind, ...('spawnerSession' in o ? { spawnerSession: (o.spawnerSession as string | null | undefined) ?? null } : {}) };
  }
  let seat: SminosRow['seat'] = null;
  if (r.seat !== undefined && r.seat !== null) {
    if (typeof r.seat !== 'object' || Array.isArray(r.seat)) return null;
    const created = (r.seat as Record<string, unknown>).created;
    seat = str(created) ? { created } : {};
  }
  return {
    session: r.session,
    alias: (r.alias as string | null | undefined) ?? '',
    former: (r.former as string[] | null | undefined) ?? [],
    kind: (r.kind as string | null | undefined) ?? null,
    opened: (r.opened as string | null | undefined) ?? null,
    thread: (r.thread as string | null | undefined) || null,
    origin,
    ...('by_machine' in r ? { by_machine: (r.by_machine as string | null | undefined) ?? null } : {}),
    state: r.state,
    ...(r.released === true || r.released === false ? { released: r.released } : {}),
    machine: r.machine,
    local: r.local,
    charge: (r.charge as string | null | undefined) ?? '',
    ...(str(r.first_joined) ? { first_joined: r.first_joined } : {}),
    seat,
    ...fleetFields(r),
  };
}

/** The same, with the time its words were said, which sminos tells as an age: `readAt`, when the row was printed. */
export function cutRowAt(raw: unknown, readAt: string): SminosRow | null {
  const row = cutRow(raw);
  const age = (raw as { summary_age?: unknown } | null)?.summary_age;
  const at = typeof age === 'number' ? Date.parse(readAt) - age * 1_000 : Number.NaN;
  return row?.summary === undefined || !Number.isFinite(at) ? row : { ...row, summary_at: new Date(at).toISOString() };
}

function fleetFields(r: Record<string, unknown>): Pick<SminosRow, 'channels' | 'summary' | 'summary_session' | 'charge_session'> {
  const out: ReturnType<typeof fleetFields> = {};
  if (Array.isArray(r.channels) && r.channels.every(str) && r.channels.length > 0) out.channels = r.channels;
  if (str(r.charge_session) && r.charge_session !== '') out.charge_session = r.charge_session;
  const said = typeof r.summary === 'object' && r.summary !== null ? (r.summary as Record<string, unknown>) : {};
  const word = (key: string) => (str(said[key]) ? said[key] : '');
  const summary = { doing: word('doing'), made: word('made'), next: word('next') };
  if (Object.values(summary).every((text) => text === '')) return out;
  out.summary = summary;
  if (str(r.summary_session) && r.summary_session !== '') out.summary_session = r.summary_session;
  return out;
}

/** sminos's state word as a peer's. An ended session is retired or gone; a word Peers does not know reads idle. */
export function peerStateOf(state: string): PeerState {
  switch (state) {
    case 'busy':
      return 'working';
    case 'waiting':
      return 'waiting';
    case 'stopped':
      return 'stopped';
    case 'retired':
    case 'gone':
      return 'ended';
    default:
      return 'idle';
  }
}
