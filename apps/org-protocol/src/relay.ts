// RL1, endpoint ↔ hub (the remote layer's Interfaces; O11's Interfaces §C): one WebSocket per endpoint, carrying
//   - text messages (JSON): the endpoint's `hello` and the hub's `welcome`, DX2's log plane as it is today (its frames
//     are desk-hub's `protocol/machine.ts`), `hb`/`hb-ack` with the lease, the machine's signed `listing` and `endpoint`
//     records, `notify` of a session's state, and the hub's `state` notice;
//   - binary messages, the channel multiplex: `[u8 type][u32 channel, big-endian][payload]`, `type` 1 open, 2 data,
//     3 close. The hub relays them without reading the payload, which is RL2's sealed channel.
// An app's socket to the machine's object carries the same binary messages. The app opens a channel with `open`, its
// channel field a tag of its own choosing; the hub assigns the channel id, unique per endpoint connection, tells the
// endpoint `open [id][the app's payload]`, and answers the app `open [id][the tag, u32]`. A refused open is answered
// the same, then `close [id][reason]` at once. `close`'s payload is a u16 reason (`CHANNEL_CLOSE`).
import { isMachineRef } from './names.ts';
import { STORE_SITES_MAX } from './store.ts';
import type { EndpointRecord, Listing, ProjectsRecord, Signed } from './types.ts';

/** RL1's version, carried in the endpoint's `hello`; a hub refuses a major it does not speak. */
export const RL1_PROTOCOL = { major: 1, minor: 0 } as const;

/** Every RL1 message, text or binary, is at most 1 MiB (RL §4.2); the hub closes a socket that sends a larger one with
 * 1009. A channel's payload is at most 256 KiB of plaintext and RL2's seal around it. */
export const RL1_MESSAGE_LIMIT = 1024 * 1024;

/** An app's socket holds at most this many channels at once (its channel list rides in a 2 KiB attachment). */
export const MAX_CHANNELS_PER_SOCKET = 64;

export const CHANNEL_HEADER_BYTES = 5;

const TYPES = { open: 1, data: 2, close: 3 } as const;
export type ChannelFrameType = keyof typeof TYPES;
const TYPE_NAMES: Record<number, ChannelFrameType> = { 1: 'open', 2: 'data', 3: 'close' };

/** A channel's close reasons, as `close`'s u16 payload. */
export const CHANNEL_CLOSE_REASONS = {
  /** Either end closed it. */
  closed: 0,
  /** The endpoint's connection ended (a reconnect, a replacement, a revocation): the app opens it again. */
  'endpoint-gone': 1,
  /** The app's socket ended. */
  'app-gone': 2,
  /** The channel id names no channel of this socket. */
  'unknown-channel': 3,
  /** The app's socket already holds `MAX_CHANNELS_PER_SOCKET` channels. */
  'too-many-channels': 4,
} as const;
export type ChannelCloseReason = keyof typeof CHANNEL_CLOSE_REASONS;

/** Each close reason's u16 payload, ready to send. */
export const CHANNEL_CLOSE = Object.fromEntries(
  Object.entries(CHANNEL_CLOSE_REASONS).map(([name, code]) => [name, new Uint8Array([code >> 8, code & 0xff])]),
) as Record<ChannelCloseReason, Uint8Array<ArrayBuffer>>;

export type ChannelFrame = { type: ChannelFrameType; channel: number; payload: Uint8Array };

/** One binary message of the multiplex. */
export function encodeChannelFrame(type: ChannelFrameType, channel: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(channel) || channel < 0 || channel > 0xffffffff) throw new TypeError('a channel id is a u32');
  const frame = new Uint8Array(CHANNEL_HEADER_BYTES + payload.length);
  frame[0] = TYPES[type];
  new DataView(frame.buffer).setUint32(1, channel);
  frame.set(payload, CHANNEL_HEADER_BYTES);
  return frame;
}

/** A binary message read as a channel frame, its payload a view of the message; null for one that is not one. */
export function decodeChannelFrame(message: ArrayBuffer | Uint8Array): ChannelFrame | null {
  const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
  if (bytes.length < CHANNEL_HEADER_BYTES) return null;
  const type = TYPE_NAMES[bytes[0]];
  if (type === undefined) return null;
  const channel = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1);
  return { type, channel, payload: bytes.subarray(CHANNEL_HEADER_BYTES) };
}

/** A `close` payload's reason by name; null for a payload that is not a u16 or a code this version does not name. */
export function closeReasonName(payload: Uint8Array): ChannelCloseReason | null {
  if (payload.length !== 2) return null;
  const code = (payload[0] << 8) | payload[1];
  const found = Object.entries(CHANNEL_CLOSE_REASONS).find(([, value]) => value === code);
  return found ? (found[0] as ChannelCloseReason) : null;
}

/** The app's tag in the hub's answer to its `open` (a u32); null for a payload that is not one. */
export function openTag(payload: Uint8Array): number | null {
  if (payload.length !== 4) return null;
  return new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0);
}

/** A tag as the `open` answer's payload. */
export function tagBytes(tag: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, tag);
  return out;
}

// ---- Text frames (the log plane's are DX2's, desk-hub's protocol/machine.ts) -------------------------------------------

/**
 * The endpoint's first message on its socket. `machine` is its ref (RL DL 19), which the hub matches against the
 * credential's own. `leaseGeneration` is the generation it held before, when it held one.
 */
export type EndpointHello = { t: 'hello'; protocol: { major: number; minor: number }; build: string; machine: string; leaseGeneration?: number; capabilities?: string[] };
/** The hub's answer to `hello`: this connection's generation (one counter with DX2's streams), and how often the
 * endpoint sends `hb`. */
export type Rl1Welcome = { t: 'welcome'; generation: number; heartbeat_ms: number; capabilities?: string[] };

/**
 * What either end of RL1 can do beyond the major it speaks (OX1), in the optional `capabilities` of the endpoint's hello
 * and the hub's welcome. `audience` (P5 O18 D9): on the welcome, the hub filters audience streams per reader and refuses
 * at upload what is out of reach, so the endpoint may upload a private session's events; on the hello, the endpoint
 * passes no audience stream down to an sminos that does not advertise it, so the hub may serve it streams. `projects`
 * (the project registry, Interfaces §C), on the welcome alone: the hub keeps the machine's `projects` record and hands
 * this connection every machine's (`projects-all` pages after the welcome, then `projects` as each is stored); a
 * connection welcomed without it is sent no record. `store` (the hosted store, store-sync.ts): on the welcome, the hub
 * keeps a store, which it says only once its Registry answers the read of a machine's owners (one deploy brings the
 * hub's parts up at different moments); on the hello, the endpoint syncs and takes presses. A machine sends nothing of
 * the store to a hub that has not said it, and the hub no `store-ask` to an endpoint that has not.
 */
/** `store-waits` (H5): the hub reads a status's `waits`, a notice's `alias` and a push's `alias` and `waiting`, so a
 * machine may send them. Listed beside `store` only where the Worker that routed the connection and the machine's
 * `Store` object both say they read them. `moved` (the session transfer), on the welcome alone: a `moved` event from the
 * machine a session is bound to binds it to the machine it names. A hub without it stores one and binds nothing. */
export const RL1_CAPABILITIES = { audience: 'audience', projects: 'projects', store: 'store', storeWaits: 'store-waits', peers: 'peers', moved: 'moved' } as const;
/** The capabilities this hub's welcome advertises whatever its Registry object runs. `projects` is added per connection,
 * once the Registry has answered that it keeps projects records. `moved` needs no such answer: while a
 * deploy replaces the hub's objects, one that meets another on older code leaves the event to be sent again. */
export const HUB_CAPABILITIES: readonly string[] = [RL1_CAPABILITIES.audience, RL1_CAPABILITIES.moved];

/** A `capabilities` list as either end sends it: at most 32 names of at most 64 characters. */
export const isCapabilities = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 32 && value.every((c) => typeof c === 'string' && c.length > 0 && c.length <= 64);
/** The endpoint's heartbeat, every `heartbeat_ms`: the hub renews the machine's lease in every project this connection
 * opened and answers `hb-ack`. */
export type Rl1Heartbeat = { t: 'hb'; generation: number };
export type Rl1HeartbeatAck = { t: 'hb-ack'; generation: number };
/** A machine-signed listing (RL6's projection) for the hub to keep and serve to the org's apps; one in `LISTING_GONE` withdraws its session. */
export type ListingFrame = { t: 'listing'; record: Signed<Listing> };
/** The machine's endpoint record (RL §4.1's direct carriers). */
export type EndpointRecordFrame = { t: 'endpoint'; record: Signed<EndpointRecord> };
/**
 * A machine's projects record (Interfaces §C). Up, the endpoint's own, for the hub to keep at its highest revision; down,
 * on an endpoint's socket and on an app's Registry socket alike, each record as the hub stores it, every machine's to
 * every member and every machine, a machine's own included.
 */
export type ProjectsRecordFrame = { t: 'projects'; record: Signed<ProjectsRecord> };
/** Every projects record the hub holds, in pages within `LISTINGS_PAGE_BYTES` (a larger record alone), `last` marking
 * the final one (an empty page when it holds none): after an endpoint's welcome, and to an app after the listings. */
export type ProjectsPageFrame = { t: 'projects-all'; records: Signed<ProjectsRecord>[]; last: boolean };
export type NotifyKind = 'waiting' | 'wrote' | 'settled';
/** What moved a `notify`'s count: a sheet question, a message, or a live request (a permission prompt). */
export type NotifyCause = 'question' | 'message' | 'request';
/**
 * A session's state: `waiting` and `wrote` push to its listed owners' devices; `pending` is its count for badges.
 * `cause` (the hosted store's design, section 8) lets the hub leave a question's or a message's push unsent to a
 * subscription that reads the store's notice for it, and keep sending a live request's; an endpoint of before sends
 * none, and a hub of before passes over it.
 */
export type NotifyFrame = { t: 'notify'; session: string; project: string; kind: NotifyKind; pending: number; cause?: NotifyCause };
/** The hosted store's nudge up, with nothing of a record: the endpoint, welcomed with `store`, is ready to be asked. */
export type StoreReadyFrame = { t: 'store-ready' };
/**
 * The hosted store's nudge down, with nothing of a record. `link` is this connection's number at the relay, which
 * every list names (store-sync.ts): the relay sends the frame only on the socket whose connection it names, once that
 * socket is welcomed, and every reconnect gets one of its own. `lists`: the hub holds nothing for the machine, or lost
 * a kind, and asks for its lists. `presses`: a press waits. `sites`: the hosted site's hosts, from the hub's own deploy
 * settings, lowercase; a certificate is taken only from a passkey whose relying party is one of them (store-press.ts).
 * The hub sends it in answer to `store-ready`, when a press arrives, and when it finds it holds nothing.
 */
export type StoreAskFrame = { t: 'store-ask'; link: number; lists: boolean; presses: boolean; sites: string[] };
/** The org state advanced to `version`: the endpoint reads `GET /machine/org/state?since=<held>`. */
export type StateNotice = { t: 'state'; version: number };
/** The hub refused a text frame (`frame` its `t`), and keeps the socket: `422 not-on-rl1` for a DX4/DX6 session-plane
 * frame, a record's refusal as the Registry answered it (`session` and `revision` name a listing, `revision` a projects
 * record, `issued` an endpoint record). */
export type Rl1Refusal = { t: 'refusal'; frame: string; status: number; error: string; message?: string; session?: string; revision?: number; issued?: string };

/** What the hub tells each app socket of a machine: whether its endpoint is connected, and each session's pending
 * count the endpoint last notified (sessions with none are left out). */
export type RelayPresence = { t: 'presence'; online: boolean; pending: Record<string, { project: string; kind: NotifyKind; pending: number }> };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

export function isEndpointHello(frame: unknown): frame is EndpointHello {
  if (!isObject(frame) || frame.t !== 'hello' || 'project' in frame) return false;
  const { protocol } = frame;
  return (
    isObject(protocol) &&
    isCount(protocol.major, 0) &&
    isCount(protocol.minor, 0) &&
    isText(frame.build, 256) &&
    isMachineRef(frame.machine) &&
    (frame.leaseGeneration === undefined || isCount(frame.leaseGeneration, 1)) &&
    (frame.capabilities === undefined || isCapabilities(frame.capabilities))
  );
}

export function isRl1Heartbeat(frame: unknown): frame is Rl1Heartbeat {
  return isObject(frame) && frame.t === 'hb' && isCount(frame.generation, 1);
}

export function isNotify(frame: unknown): frame is NotifyFrame {
  return (
    isObject(frame) &&
    frame.t === 'notify' &&
    isText(frame.session, 256) &&
    isText(frame.project, 256) &&
    (frame.kind === 'waiting' || frame.kind === 'wrote' || frame.kind === 'settled') &&
    isCount(frame.pending, 0) &&
    (!('cause' in frame) || frame.cause === 'question' || frame.cause === 'message' || frame.cause === 'request')
  );
}

/** Exactly the keys of `keys`, on a plain object. */
const only = (frame: unknown, keys: readonly string[]): frame is Record<string, unknown> => {
  if (!isObject(frame)) return false;
  const proto: unknown = Object.getPrototypeOf(frame);
  const own = Object.keys(frame);
  return (proto === Object.prototype || proto === null) && own.length === keys.length && keys.every((key) => own.includes(key));
};

/** A host as a passkey's relying party names one: lowercase labels, no scheme, port or path. */
export const isSiteHost = (value: unknown): value is string => typeof value === 'string' && value.length <= 253 && /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(value);

export function isStoreReady(frame: unknown): frame is StoreReadyFrame {
  return only(frame, ['t']) && frame.t === 'store-ready';
}

/** Hub-reported live presence of one enrolled machine (Phase 3, RL1 `peers`). Advisory discovery only. */
export type MachinePresence = {
  ref: string;
  online: boolean;
  seen: string | null;
  endpointPeerRpc: boolean;
  sminosPeerRpc: boolean;
  readOnly: boolean | null;
  allowPeerRpc: boolean | null;
  ceiling: string | null;
};

/** Whole presence snapshot sent to a `peers`-capable endpoint after its welcome; `rev` orders against `machines` deltas. */
export type MachinesAllFrame = { t: 'machines-all'; rev: number; machines: MachinePresence[] };
/** Incremental presence change for one machine ref, ordered by monotonic `rev`. */
export type MachinesDeltaFrame = { t: 'machines'; rev: number; machine: MachinePresence };
/** Endpoint -> hub report of its local peer-RPC readiness and resolved effective policy. */
export type PeerStatusFrame = {
  t: 'peer-status';
  sminosPeerRpc: boolean;
  readOnly: boolean;
  allowPeerRpc: boolean;
  ceiling: string;
};
/** Hub -> endpoint nudge that delegation certificates or retirements changed (`GET /machine/org/state`). */
export type CertsNotice = { t: 'certs' };
/** What the hub tells a peer socket on `GET /machine/peer/:ref`: online state only, never pending session counts. */
export type PeerPresence = { t: 'presence'; online: boolean };

const PEER_CEILINGS = new Set(['plan', 'default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']);
const isOptionalCeiling = (value: unknown): value is string | null => value === null || (typeof value === 'string' && PEER_CEILINGS.has(value));
const isOptionalBool = (value: unknown): value is boolean | null => value === null || typeof value === 'boolean';
const isOptionalSeen = (value: unknown): value is string | null => value === null || isText(value, 64);

export function isMachinePresence(value: unknown): value is MachinePresence {
  return (
    isObject(value) &&
    isMachineRef(value.ref) &&
    typeof value.online === 'boolean' &&
    isOptionalSeen(value.seen) &&
    typeof value.endpointPeerRpc === 'boolean' &&
    typeof value.sminosPeerRpc === 'boolean' &&
    isOptionalBool(value.readOnly) &&
    isOptionalBool(value.allowPeerRpc) &&
    isOptionalCeiling(value.ceiling)
  );
}

export function isMachinesAll(frame: unknown): frame is MachinesAllFrame {
  return (
    isObject(frame) &&
    frame.t === 'machines-all' &&
    isCount(frame.rev, 0) &&
    Array.isArray(frame.machines) &&
    frame.machines.length <= 4096 &&
    frame.machines.every(isMachinePresence)
  );
}

export function isMachinesDelta(frame: unknown): frame is MachinesDeltaFrame {
  return isObject(frame) && frame.t === 'machines' && isCount(frame.rev, 0) && isMachinePresence(frame.machine);
}

export function isPeerStatus(frame: unknown): frame is PeerStatusFrame {
  return (
    only(frame, ['t', 'sminosPeerRpc', 'readOnly', 'allowPeerRpc', 'ceiling']) &&
    frame.t === 'peer-status' &&
    typeof frame.sminosPeerRpc === 'boolean' &&
    typeof frame.readOnly === 'boolean' &&
    typeof frame.allowPeerRpc === 'boolean' &&
    typeof frame.ceiling === 'string' &&
    PEER_CEILINGS.has(frame.ceiling)
  );
}

export function isCertsNotice(frame: unknown): frame is CertsNotice {
  return isObject(frame) && frame.t === 'certs';
}

export function isStoreAsk(frame: unknown): frame is StoreAskFrame {
  if (!only(frame, ['t', 'link', 'lists', 'presses', 'sites']) || frame.t !== 'store-ask') return false;
  const { sites } = frame;
  return (
    isCount(frame.link, 1) &&
    typeof frame.lists === 'boolean' &&
    typeof frame.presses === 'boolean' &&
    Array.isArray(sites) &&
    sites.length <= STORE_SITES_MAX &&
    sites.every(isSiteHost) &&
    new Set(sites).size === sites.length
  );
}

