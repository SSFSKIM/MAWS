// What a member reads of the hub's store, and where (Z4; docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md,
// Interfaces). Fleet Web's page, the MAWS app and the components build against these shapes and paths; the hub
// answers them. Every shape has a guard held to its exact keys, as the store's other modules' are.
//
// A page reconciles against the index, by digest: for each kind, the records it may read as `{ id, digest }`, or for a
// kind kept by streams each readable stream with the numbers it shows (`from`, `to`, `count`) and `shownStreamDigest`
// of exactly the records shown, their numbers with their record digests (the hub takes a replacement at a number it
// holds, which changes no number). It fetches what it lacks and drops what the index no longer names; a feed frame only
// says when to read again. A press is in the index as a summary, and its fate is read by its key.
import { canonicalize } from './canonical.ts';
import { isIsoMillis, isMachineName, isMachineRef } from './names.ts';
import { sha256Hex } from './sha256.ts';
import { isBase64urlOf } from './base64url.ts';
import { isStoreBody, isStoreEnvelope, isStoreId, isStoreKey, isStoreKind, isStoreName, isStoreNoticeId, recordDigest, STORE_RECORDS_MAX, type StoreBody, type StoreEnvelope } from './store.ts';
import { isPressFate, PRESS_REFUSALS, type PressFate, type PressRefusal } from './store-answer.ts';
import { isPress, isPressLines, PRESS_STATES, type Press, type PressLine, type PressState } from './store-press.ts';
import { exactly, isHex64, isListOf, isStoreCount, isStoreText, type Hex64 } from './store-shape.ts';

export type StoreMachines = { v: 1; machines: Array<{ ref: string; name: string; store: boolean }> };
/** `digest` is `shownStreamDigest` of the records shown; `session` is the stream's when its records are a session's;
 * `mark` is how far the member has read it. */
export type StoreIndexStream = { project: string; writer: string; session: string | null; from: number; to: number; count: number; digest: Hex64; mark: number | null };
/**
 * The digest of the records a member is shown of one stream: SHA-256, hexadecimal, of the canonical list of their
 * `[seq, record digest]` pairs in rising `seq`. The index's `StoreIndexStream.digest`; a page computes it from the
 * `StoreRead.digest` of each record it holds of the stream. The machine's list keeps H0's `streamDigest`, of the numbers
 * alone.
 */
export function shownStreamDigest(shown: ReadonlyArray<{ seq: number; digest: Hex64 }>): Hex64 {
  return sha256Hex(canonicalize([...shown].sort((a, b) => a.seq - b.seq).map((r) => [r.seq, r.digest])));
}
type IndexKind = { kind: string; listed: string; status: { on: boolean; readOnly: boolean; set: number | null }; private: number };
export type StoreIndexKind = (IndexKind & { form: 'whole'; records: Array<{ id: string; digest: Hex64 }> }) | (IndexKind & { form: 'streams'; streams: StoreIndexStream[] });
/** `lines`: the press's lines, given only to the member who pressed it, only on a read that asks for them
 * (`storePressLinesPath`), and only while the press waits or is handed: once it is answered the hub has erased them.
 * Every other answer is the shape of before, which a reader of before takes. */
export type StorePressView = { fate: PressFate; kind: string; record: string | null; recorded: string; lines?: PressLine[] };
/** `parts`: the answer's parts held; it rises when the fate is worth reading again. */
export type StorePressSummary = { key: string; kind: string; record: string | null; recorded: string; state: PressState; parts: number };
export type StoreIndex = { v: 1; machine: string; heard: string | null; silent: boolean; kinds: StoreIndexKind[]; presses: StorePressSummary[] };
export type StoreRead = { envelope: StoreEnvelope; body: StoreBody; digest: Hex64 };
/** 1 to `STORE_RECORDS_MAX` ids, none twice. */
export type StoreRecordsRead = { v: 1; kind: string; ids: string[] };
/** `rest`: asked for, readable, and left out for the call's size. */
export type StoreRecordsReadAnswer = { v: 1; records: StoreRead[]; rest: string[] };
export type StoreStreamRead = { v: 1; records: StoreRead[]; more: boolean };
export type StorePressCall = { v: 1; press: Press };
export type StoreMarkCall = { v: 1; kind: string; project: string; writer: string; seq: number };
export type StoreMark = { v: 1; seq: number };
/** `kinds`: 1 to 16 store kinds, none twice. */
export type StorePushCall = { v: 1; endpoint: string; keys: { p256dh: string; auth: string }; kinds: string[] };
export type StoreFeedFrame = { t: 'store'; machine: string; kinds: string[] } | { t: 'press'; machine: string; key: string };
/**
 * A push's payload. `alias` (H5): the notice's own, who it is from where the Mac's name does not say. `waiting` (H5):
 * what waits on the member this push goes to, across their machines (open questions and blocking tasks); absent where
 * it cannot be told, never sent low. A push of before carries neither, and a worker of before reads it by its exact
 * keys, so the hub adds each only where it has one.
 */
export type StorePush =
  | { v: 1; store: 'notice'; machine: string; name: string; kind: string; record: string; notice: string; line: string; session: string | null; alias?: string; waiting?: number }
  | { v: 1; store: 'private'; machine: string; name: string; kind: string; count: number; waiting?: number };
/** A member's read of their own count (`STORE_MEMBER_PATHS.waiting`): the `waiting` a push to them would carry now, or
 * null where a push would carry none. */
export type StoreWaiting = { v: 1; waiting: number | null };

/** Each refusal of a member's store route, with the status it is answered under. */
export const STORE_MEMBER_REFUSALS = {
  'bad-shape': 400,
  'no-session': 401,
  'foreign-site': 403,
  'not-yours': 403,
  'not-found': 404,
  handed: 409,
  answered: 409,
  'key-used': 409,
  'unknown-bytes': 409,
  'too-many': 409,
  'not-wanted': 409,
  'too-large': 413,
  range: 416,
  'hash-mismatch': 422,
  'press-refused': 422,
} as const;
export type StoreMemberRefused = { error: keyof typeof STORE_MEMBER_REFUSALS; message?: string; refusal?: PressRefusal | 'too-new'; detail?: string };

/** The most kinds one subscription reads. */
export const STORE_PUSH_KINDS_MAX = 16;

// ---- The routes --------------------------------------------------------------------------------------------------

/** The routes that name no machine. */
export const STORE_MEMBER_PATHS = {
  challenge: '/api/store/session/challenge',
  session: '/api/store/session',
  machines: '/api/store/machines',
  push: '/api/store/push',
  socket: '/api/store/socket',
  /** GET: the caller's own count, `StoreWaiting` (H5). */
  waiting: '/api/store/waiting',
} as const;

/** `<m>`, a machine's routes' root. Throws for what is no machine ref. */
export function storeMachinePath(ref: string): string {
  if (!isMachineRef(ref)) throw new TypeError('a machine is named by its ref');
  return `${STORE_MEMBER_PATHS.machines}/${ref}`;
}

const query = (fields: Record<string, string | number>) =>
  Object.entries(fields)
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`)
    .join('&');

export const storeIndexPath = (ref: string) => `${storeMachinePath(ref)}/index`;
export const storeRecordsPath = (ref: string) => `${storeMachinePath(ref)}/records`;
export const storeStreamPath = (ref: string, at: { kind: string; project: string; writer: string; after: number }) => `${storeMachinePath(ref)}/stream?${query(at)}`;
export function storeFilePath(ref: string, sha256: Hex64, at: { kind: string; record: string }): string {
  if (!isHex64(sha256)) throw new TypeError('a file is named by its SHA-256');
  return `${storeMachinePath(ref)}/bytes/${sha256}?${query(at)}`;
}
export const storeMarksPath = (ref: string) => `${storeMachinePath(ref)}/marks`;
export function storeUploadPath(ref: string, sha256: Hex64): string {
  if (!isHex64(sha256)) throw new TypeError('a file is named by its SHA-256');
  return `${storeMachinePath(ref)}/uploads/${sha256}`;
}
export const storePressesPath = (ref: string) => `${storeMachinePath(ref)}/presses`;
export function storePressPath(ref: string, key: string): string {
  if (!isStoreKey(key)) throw new TypeError('a press is named by a store key');
  return `${storePressesPath(ref)}/${key}`;
}
export const storeCancelPath = (ref: string, key: string) => `${storePressPath(ref, key)}/cancel`;
/** A press's read that asks for its lines while it is open: a reader that takes `StorePressView.lines` says so here,
 * since a reader of before refuses a view with them. */
export const storePressLinesPath = (ref: string, key: string) => `${storePressPath(ref, key)}?lines=1`;

// ---- The guards --------------------------------------------------------------------------------------------------

const isRecordOrNull = (value: unknown): boolean => value === null || isStoreId(value);
const isProject = (value: unknown): value is string => isStoreName(value, 64);
const isWriter = (value: unknown): value is string => isStoreName(value, 160);
const isSessionName = (value: unknown): boolean => value === null || isStoreName(value, 128);

export function isStoreMachines(value: unknown): value is StoreMachines {
  if (!exactly(value, ['v', 'machines']) || value.v !== 1 || !Array.isArray(value.machines)) return false;
  const item = (m: unknown): m is { ref: string; name: string; store: boolean } =>
    exactly(m, ['ref', 'name', 'store']) && isMachineRef(m.ref) && typeof m.name === 'string' && isMachineName(m.name) && typeof m.store === 'boolean';
  return isListOf(value.machines, Number.MAX_SAFE_INTEGER, item, (m) => m.ref);
}

export function isStoreIndexStream(value: unknown): value is StoreIndexStream {
  if (!exactly(value, ['project', 'writer', 'session', 'from', 'to', 'count', 'digest', 'mark'])) return false;
  const { from, to, count } = value;
  return (
    isProject(value.project) &&
    isWriter(value.writer) &&
    isSessionName(value.session) &&
    isStoreCount(from, 1) &&
    isStoreCount(to, from) &&
    isStoreCount(count, 1) &&
    count - 1 <= to - from &&
    isHex64(value.digest) &&
    (value.mark === null || isStoreCount(value.mark, 1))
  );
}

const isIndexStatus = (value: unknown): boolean =>
  exactly(value, ['on', 'readOnly', 'set']) && typeof value.on === 'boolean' && typeof value.readOnly === 'boolean' && (value.set === null || isStoreCount(value.set, 1));

const isIndexRecord = (value: unknown): value is { id: string; digest: Hex64 } => exactly(value, ['id', 'digest']) && isStoreId(value.id) && isHex64(value.digest);

export function isStoreIndexKind(value: unknown): value is StoreIndexKind {
  const head = ['kind', 'listed', 'status', 'private', 'form'];
  let listed: boolean;
  if (exactly(value, [...head, 'records'])) listed = value.form === 'whole' && isListOf(value.records, Number.MAX_SAFE_INTEGER, isIndexRecord, (r) => r.id);
  else if (exactly(value, [...head, 'streams'])) listed = value.form === 'streams' && isListOf(value.streams, Number.MAX_SAFE_INTEGER, isStoreIndexStream, (s) => `${s.project}\n${s.writer}`);
  else return false;
  return listed && isStoreKind(value.kind) && isIsoMillis(value.listed) && isIndexStatus(value.status) && isStoreCount(value.private, 0);
}

export function isStorePressSummary(value: unknown): value is StorePressSummary {
  return (
    exactly(value, ['key', 'kind', 'record', 'recorded', 'state', 'parts']) &&
    isStoreKey(value.key) &&
    isStoreKind(value.kind) &&
    isRecordOrNull(value.record) &&
    isIsoMillis(value.recorded) &&
    (PRESS_STATES as readonly unknown[]).includes(value.state) &&
    isStoreCount(value.parts, 0)
  );
}

export function isStorePressView(value: unknown): value is StorePressView {
  if (!exactly(value, ['fate', 'kind', 'record', 'recorded'], ['lines']) || !isPressFate(value.fate) || !isStoreKind(value.kind) || !isRecordOrNull(value.record) || !isIsoMillis(value.recorded)) return false;
  return value.lines === undefined || (value.fate.state !== 'answered' && isPressLines(value.lines));
}

export function isStoreIndex(value: unknown): value is StoreIndex {
  return (
    exactly(value, ['v', 'machine', 'heard', 'silent', 'kinds', 'presses']) &&
    value.v === 1 &&
    isMachineRef(value.machine) &&
    (value.heard === null || isIsoMillis(value.heard)) &&
    typeof value.silent === 'boolean' &&
    isListOf(value.kinds, Number.MAX_SAFE_INTEGER, isStoreIndexKind, (k) => k.kind) &&
    isListOf(value.presses, Number.MAX_SAFE_INTEGER, isStorePressSummary, (p) => p.key)
  );
}

/** A record as a member reads it: its envelope, its body, and the digest of the two, which must be theirs. */
export function isStoreRead(value: unknown): value is StoreRead {
  if (!exactly(value, ['envelope', 'body', 'digest']) || !isStoreEnvelope(value.envelope) || !isStoreBody(value.body) || !isHex64(value.digest)) return false;
  return recordDigest(value.envelope, value.body) === value.digest;
}

export function isStoreRecordsRead(value: unknown): value is StoreRecordsRead {
  if (!exactly(value, ['v', 'kind', 'ids'])) return false;
  const { ids } = value;
  return value.v === 1 && isStoreKind(value.kind) && isListOf(ids, STORE_RECORDS_MAX, isStoreId, (id) => id) && ids.length > 0;
}

export function isStoreRecordsReadAnswer(value: unknown): value is StoreRecordsReadAnswer {
  return (
    exactly(value, ['v', 'records', 'rest']) &&
    value.v === 1 &&
    isListOf(value.records, STORE_RECORDS_MAX, isStoreRead, (r) => r.envelope.id) &&
    isListOf(value.rest, STORE_RECORDS_MAX, isStoreId, (id) => id)
  );
}

export function isStoreStreamRead(value: unknown): value is StoreStreamRead {
  return exactly(value, ['v', 'records', 'more']) && value.v === 1 && isListOf(value.records, STORE_RECORDS_MAX, isStoreRead, (r) => r.envelope.id) && typeof value.more === 'boolean';
}

export function isStorePressCall(value: unknown): value is StorePressCall {
  return exactly(value, ['v', 'press']) && value.v === 1 && isPress(value.press);
}

export function isStoreMarkCall(value: unknown): value is StoreMarkCall {
  return exactly(value, ['v', 'kind', 'project', 'writer', 'seq']) && value.v === 1 && isStoreKind(value.kind) && isProject(value.project) && isWriter(value.writer) && isStoreCount(value.seq, 1);
}

export function isStoreMark(value: unknown): value is StoreMark {
  return exactly(value, ['v', 'seq']) && value.v === 1 && isStoreCount(value.seq, 1);
}

/** An `https:` URL of at most 2,048 characters, as a push service gives a subscription's endpoint. */
function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export function isStorePushCall(value: unknown): value is StorePushCall {
  if (!exactly(value, ['v', 'endpoint', 'keys', 'kinds']) || value.v !== 1 || !isPushEndpoint(value.endpoint)) return false;
  const { keys, kinds } = value;
  return exactly(keys, ['p256dh', 'auth']) && isBase64urlOf(keys.p256dh, 65) && isBase64urlOf(keys.auth, 16) && isListOf(kinds, STORE_PUSH_KINDS_MAX, isStoreKind, (k) => k) && kinds.length > 0;
}

export function isStoreFeedFrame(value: unknown): value is StoreFeedFrame {
  if (exactly(value, ['t', 'machine', 'kinds'])) {
    const { kinds } = value;
    return value.t === 'store' && isMachineRef(value.machine) && isListOf(kinds, Number.MAX_SAFE_INTEGER, isStoreKind, (k) => k) && kinds.length > 0;
  }
  return exactly(value, ['t', 'machine', 'key']) && value.t === 'press' && isMachineRef(value.machine) && isStoreKey(value.key);
}

export function isStorePush(value: unknown): value is StorePush {
  const head = (v: Record<string, unknown>) =>
    v.v === 1 && isMachineRef(v.machine) && typeof v.name === 'string' && isMachineName(v.name) && isStoreKind(v.kind) && (v.waiting === undefined || isStoreCount(v.waiting, 0));
  if (exactly(value, ['v', 'store', 'machine', 'name', 'kind', 'count'], ['waiting'])) return value.store === 'private' && head(value) && isStoreCount(value.count, 1);
  return (
    exactly(value, ['v', 'store', 'machine', 'name', 'kind', 'record', 'notice', 'line', 'session'], ['alias', 'waiting']) &&
    value.store === 'notice' &&
    head(value) &&
    isStoreId(value.record) &&
    isStoreNoticeId(value.notice) &&
    isStoreText(value.line, 240) &&
    isSessionName(value.session) &&
    (value.alias === undefined || isStoreText(value.alias, 64))
  );
}

export function isStoreWaiting(value: unknown): value is StoreWaiting {
  return exactly(value, ['v', 'waiting']) && value.v === 1 && (value.waiting === null || isStoreCount(value.waiting, 0));
}

export function isStoreMemberRefused(value: unknown): value is StoreMemberRefused {
  if (!exactly(value, ['error'], ['message', 'refusal', 'detail'])) return false;
  const { error, message, refusal, detail } = value;
  return (
    typeof error === 'string' &&
    Object.hasOwn(STORE_MEMBER_REFUSALS, error) &&
    (message === undefined || isStoreText(message, 1024)) &&
    (refusal === undefined || refusal === 'too-new' || (PRESS_REFUSALS as readonly unknown[]).includes(refusal)) &&
    (detail === undefined || isStoreText(detail, 64))
  );
}
