// The records of Fleet View's two kinds of the hosted store (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// F1, F3, F5; Interfaces, "The records"): what a machine sends and FV4 reads. A `session` record is one session of the
// machine as its sminos lists it, carried by an allowlist of sminos's own field names (`FLEET_ROW_FIELDS`, `fleetRow`). A
// `channel` record is one channel as the machine's copy of its log says, cut so that it names no session
// (`cutChannel`, the one place a `channel show` object is read). Both read openly, as Peers' `cutRow` does: a field
// they do not know is dropped, since a newer sminos adds fields, and a field they know that is not of its type is left
// out. Which rows are sent, which threads are open and when a read runs are the reader's (src/endpoint/fleet/), not these.
import * as z from 'zod';

export const SESSION_KIND = 'session';
export const CHANNEL_KIND = 'channel';

/** The fields of a `sminos list --org --json` row a `session` record carries, under sminos's names (F3). */
export const FLEET_ROW_FIELDS = [
  'session', 'alias', 'short', 'machine', 'project', 'project_id', 'project_kind',
  'kind', 'opened', 'thread', 'former', 'origin', 'by_machine', 'first_joined', 'seat',
  'state', 'state_age', 'released', 'charge', 'charge_age', 'status', 'summary', 'summary_age',
  'channels', 'owners',
] as const;
// `origin` keeps `kind` and `spawnerSession` alone, as sminos gave them (already null where its audience withholds the
// spawner); `seat` keeps `created` alone; `summary` is sminos's object of strings.

const age = z.number().nullable(); // seconds before `read_at`; null where sminos has none
const text = z.string();

/** A row as a `session` record carries it: `session`, `machine` and `state` always, every other field where it read. */
export const FleetRowSchema = z.strictObject({
  session: z.string().min(1),
  alias: text.optional(),
  short: text.optional(),
  machine: text,
  project: text.optional(),
  project_id: text.optional(),
  project_kind: text.optional(),
  kind: text.nullable().optional(),
  opened: text.nullable().optional(),
  thread: text.nullable().optional(),
  former: z.array(text).optional(),
  origin: z.strictObject({ kind: text, spawnerSession: text.nullable().optional() }).nullable().optional(),
  by_machine: text.nullable().optional(),
  first_joined: text.nullable().optional(),
  seat: z.strictObject({ created: text.optional() }).nullable().optional(),
  state: text,
  state_age: age.optional(),
  released: z.boolean().optional(),
  charge: text.nullable().optional(), // null: drawn from another session of the thread that the reader could not clear (F3)
  charge_age: age.optional(),
  status: text.nullable().optional(), // null as `charge`
  summary: z.record(z.string(), text).nullable().optional(),
  summary_age: age.optional(),
  channels: z.array(text).optional(),
  owners: z.array(text).nullable().optional(),
});
export type FleetRow = z.infer<typeof FleetRowSchema>;

/** A `session` record's body. Its envelope: id, the session's id; whose, { of: 'session', session, project, owners } with the
 *  owners resolved (F4) and the project the endpoint's member frame names, null where it is no store name; lapses null; no bytes; no notice. */
export const SessionBodySchema = z.strictObject({
  v: z.literal(1),
  read_at: z.string(), // ISO, milliseconds: every `*_age` of `row` is seconds before it (F3)
  lane: z.enum(['A', 'B']), // the endpoint's own record
  appSessionId: z.string().nullable(), // lane B: the endpoint's join, else the one last kept for this session; lane A: null
  row: FleetRowSchema, // sminos's names, FLEET_ROW_FIELDS alone
});
export type SessionBody = z.infer<typeof SessionBodySchema>;

const REQUEST_STATES = ['pending', 'applied', 'refused', 'duplicate', 'withheld'] as const;
const op = z.enum(['add', 'remove']);

/** A `channel` record's body. Its envelope: id, the channel's id; whose, { of: 'machine' }; lapses null; no bytes; no notice. */
export const ChannelBodySchema = z.strictObject({
  v: z.literal(1),
  id: z.string().min(1),
  name: z.string(),
  /** The last lead event this machine's copy honours; null: the copy cannot say. `thread` null with `cut` false: the lead was cleared. */
  lead: z.strictObject({ thread: z.string().nullable(), cut: z.boolean(), ts: z.string(), seq: z.number() }).nullable(),
  /** The last honoured pin or unpin of each machine. `person`: the machine whose person wrote it; null for a member's. */
  pins: z.array(z.strictObject({ machine: z.string(), op, id: z.string().nullable(), person: z.string().nullable(), ts: z.string(), seq: z.number() })),
  /** The requests this machine wrote (`mine`), with what became of each. */
  requests: z.array(z.strictObject({ id: z.string(), op, thread: z.string().nullable(), ts: z.string().nullable(), state: z.enum(REQUEST_STATES), reason: z.string().nullable() })),
  /** The pool's machines devcloud answered for. `owner`: the owning thread's id, where open. */
  hosts: z.array(z.strictObject({ machine: z.string(), adopted: z.boolean(), provider: z.string().nullable(), created: z.number().nullable(), spent: z.number().nullable(), currency: z.string().nullable(), owner: z.string().nullable() })),
});
export type ChannelBody = z.infer<typeof ChannelBodySchema>;

// ---- reading what sminos printed ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStr = (value: unknown): value is string => typeof value === 'string';
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isStrs = (value: unknown): value is string[] => Array.isArray(value) && value.every(isStr);
const strOrNull = (value: unknown): string | null => (isStr(value) ? value : null);
const numOrNull = (value: unknown): number | null => (isNum(value) ? value : null);

// How each listed field is read: its value as carried, or undefined where it is not of its type (left out).
const READ: { [K in (typeof FLEET_ROW_FIELDS)[number]]: (value: unknown) => unknown } = {
  session: (v) => v,
  machine: (v) => v,
  state: (v) => v,
  alias: (v) => (isStr(v) ? v : undefined),
  short: (v) => (isStr(v) ? v : undefined),
  project: (v) => (isStr(v) ? v : undefined),
  project_id: (v) => (isStr(v) ? v : undefined),
  project_kind: (v) => (isStr(v) ? v : undefined),
  charge: (v) => (v === null || isStr(v) ? v : undefined),
  status: (v) => (v === null || isStr(v) ? v : undefined),
  kind: (v) => (v === null || isStr(v) ? v : undefined),
  opened: (v) => (v === null || isStr(v) ? v : undefined),
  thread: (v) => (v === null || isStr(v) ? v : undefined),
  by_machine: (v) => (v === null || isStr(v) ? v : undefined),
  first_joined: (v) => (v === null || isStr(v) ? v : undefined),
  state_age: (v) => (v === null || isNum(v) ? v : undefined),
  charge_age: (v) => (v === null || isNum(v) ? v : undefined),
  summary_age: (v) => (v === null || isNum(v) ? v : undefined),
  released: (v) => (typeof v === 'boolean' ? v : undefined),
  former: (v) => (isStrs(v) ? [...v] : undefined),
  channels: (v) => (isStrs(v) ? [...v] : undefined),
  owners: (v) => (v === null ? null : isStrs(v) ? [...v] : undefined),
  summary: (v) => (v === null ? null : isObj(v) && Object.values(v).every(isStr) ? { ...(v as Record<string, string>) } : undefined),
  origin: (v) => {
    if (v === null) return null;
    if (!isObj(v) || !isStr(v.kind)) return undefined;
    if (!('spawnerSession' in v)) return { kind: v.kind };
    return v.spawnerSession === null || isStr(v.spawnerSession) ? { kind: v.kind, spawnerSession: v.spawnerSession } : undefined;
  },
  seat: (v) => (v === null ? null : isObj(v) ? (isStr(v.created) ? { created: v.created } : {}) : undefined),
};

/** A listed row as a `session` record carries it (F3); null where `session`, `machine`, `state` or `local` is not of its type. */
export function fleetRow(raw: unknown): FleetRow | null {
  if (!isObj(raw)) return null;
  if (!isStr(raw.session) || raw.session === '' || !isStr(raw.machine) || !isStr(raw.state) || typeof raw.local !== 'boolean') return null;
  const row: Obj = {};
  for (const field of FLEET_ROW_FIELDS) {
    if (!(field in raw)) continue;
    const value = READ[field](raw[field]);
    if (value !== undefined) row[field] = value;
  }
  return row as FleetRow;
}

// ---- the cut of a channel (F5) ----

/** A request's id and a person's pin's, as sminos writes them (uuid4().hex). */
const EVENT_ID = /^[0-9a-f]{32}$/;
/** A reason kept as given: a plain word. */
const PLAIN_WORD = /^[a-z0-9-]+$/;
/** An event's time as sminos writes it (`now`, UTC ISO-8601, its fraction optional): a log's `ts` is free text to sminos's
 *  parser, so a time is held to this form here and nothing else is carried in its place. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const isTime = (value: unknown): value is string => isStr(value) && TIME.test(value);
/** A person's writer, `<machine>/human`, by sminos's grammar (`person_writer`): a machine's name that is neither `hub` nor `legacy`. */
const PERSON_WRITER = /^([A-Za-z0-9][A-Za-z0-9._-]{0,62})\/human$/;
const NOT_MACHINES = new Set(['hub', 'legacy']);

/** The machine whose person wrote a pin; null for any other writer, a member's among them. */
function personOf(writer: unknown): string | null {
  if (!isStr(writer)) return null;
  const machine = PERSON_WRITER.exec(writer)?.[1];
  return machine === undefined || NOT_MACHINES.has(machine.toLowerCase()) ? null : machine;
}

const isOp = (value: unknown): value is 'add' | 'remove' => value === 'add' || value === 'remove';

/**
 * What `sminos channel show <id> --json` printed, cut to a `channel` record's body (F5): null where its id or name is not
 * of its type. `open`: the thread ids of this machine's open sessions sent in the same step; a thread's id outside it
 * is null wherever it would be named, and a lead so nulled says it is cut. A time is carried only in the form sminos
 * writes one (a lead or pin event with another is dropped, a request's is null). Never carried: the members, the pool's
 * counts, a request's session, target, writer and machine, a request this machine did not write, a host's account and
 * creator and its owner's session and alias, the devcloud coverage, and a writer that is not a person's.
 */
export function cutChannel(shown: unknown, open: ReadonlySet<string>): ChannelBody | null {
  if (!isObj(shown) || !isStr(shown.id) || shown.id === '' || !isStr(shown.name)) return null;
  const kept = (thread: unknown): string | null => (isStr(thread) && open.has(thread) ? thread : null);

  let lead: ChannelBody['lead'] = null; // absent, or not of its shape: this copy cannot say
  const event = shown.lead_event;
  if (isObj(event) && (event.thread === null || isStr(event.thread)) && isTime(event.ts) && isNum(event.seq)) {
    const thread = kept(event.thread);
    lead = { thread, cut: event.thread !== null && thread === null, ts: event.ts, seq: event.seq };
  }

  const pins: ChannelBody['pins'] = [];
  for (const pin of Array.isArray(shown.pins) ? shown.pins : []) {
    if (!isObj(pin) || !isStr(pin.machine) || !isOp(pin.op) || !isTime(pin.ts) || !isNum(pin.seq)) continue;
    const person = personOf(pin.writer);
    pins.push({ machine: pin.machine, op: pin.op, id: person !== null && isStr(pin.id) && EVENT_ID.test(pin.id) ? pin.id : null, person, ts: pin.ts, seq: pin.seq });
  }

  const requests: ChannelBody['requests'] = [];
  for (const request of Array.isArray(shown.requests) ? shown.requests : []) {
    if (!isObj(request) || request.mine !== true || !isStr(request.id) || !isOp(request.op)) continue;
    const state = REQUEST_STATES.find((word) => word === request.state);
    if (state === undefined) continue;
    const reason = isStr(request.reason) && PLAIN_WORD.test(request.reason) ? request.reason : null;
    requests.push({ id: request.id, op: request.op, thread: kept(request.thread), ts: isTime(request.ts) ? request.ts : null, state, reason });
  }

  const hosts: ChannelBody['hosts'] = [];
  for (const entry of Array.isArray(shown.pool) ? shown.pool : []) {
    if (!isObj(entry) || !isStr(entry.machine) || !isObj(entry.vm)) continue;
    const vm = entry.vm;
    hosts.push({
      machine: entry.machine,
      adopted: vm.adopted === true,
      provider: strOrNull(vm.provider),
      created: numOrNull(vm.created),
      spent: numOrNull(vm.spent),
      currency: strOrNull(vm.currency),
      owner: isObj(vm.owner) ? kept(vm.owner.thread) : null,
    });
  }

  return { v: 1, id: shown.id, name: shown.name, lead, pins, requests, hosts };
}
