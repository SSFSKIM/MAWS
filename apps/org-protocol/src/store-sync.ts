// The hosted store's sync (Z1; docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, Interfaces): how a
// machine keeps the hub's copy current. The machine pushes what it holds and the hub asks for what it lacks; there is
// no log of changes and no position to agree on, so a restart, a lost answer and a hub that lost its data are one case.
//
// The calls, each a POST of JSON under the machine's credential unless it says otherwise. A refusal is `StoreRefused`
// with the status `STORE_REFUSALS` gives its name.
//
//   STORE_PATHS.list          StoreList -> StoreListAnswer. Refused `stale-link` when `link` is not the machine's
//                             present, welcomed connection or is below a link the store took a list of; `stale-list`
//                             when `list` is below the last taken for the kind on this link; `list-reused` for the last
//                             taken number with other content. The same list again is answered again, from what the
//                             hub lacks at that moment.
//   STORE_PATHS.records       StoreRecordsCall -> StoreRecordsAnswer. Refused `stale-list` when `(link, list)` is not
//                             the latest list taken for the kind. Each record is taken or not by itself.
//   PUT storeBytesPath(sha)   a file's bytes -> StoreBytesAnswer. Refused `not-wanted` when no record the hub holds
//                             for the machine names the file, `hash-mismatch`, `too-large`. A file the hub already
//                             holds is answered as the first time, and never written over.
//   STORE_PATHS.presses       StorePressesCall -> StorePressesAnswer (store-answer.ts)
//   GET storeBytesPath(sha)   -> the bytes of a file that a press not yet answered names; `not-found`
//   STORE_PATHS.answers       StoreAnswersCall -> StoreAnswersAnswer (store-answer.ts)
//
// `link` is the relay's connection number for the machine's ref, which never falls, and not RL1's generation, which is
// a name's and starts again after a rename. The hub tells it in `store-ask` (relay.ts). The store that compares links
// is therefore keyed by the org and the machine's ref, as the relay object is: one keyed by a name, or one that
// outlived an enrollment under a new ref, would see the count start again and refuse that machine for good.
//
// A whole list's answer wants every record the hub lacks, holds under another digest, or holds under that digest and
// not yet whole (a file of it missing). A stream list's answer is per stream: see `StoreStream`.
import { canonicalize } from './canonical.ts';
import { utf8 } from './keys.ts';
import { sha256Hex } from './sha256.ts';
import { exactly, isHex64, isListOf, isStoreCount, isStoreText, type Hex64 } from './store-shape.ts';
import {
  isStoreId,
  isStoreKey,
  isStoreKind,
  isStoreOwners,
  isStoreRecord,
  isStreamName,
  STORE_CALL_MAX_BYTES,
  STORE_FILE_MAX_BYTES,
  STORE_LIST_MAX_ENTRIES,
  STORE_LIST_MAX_STREAMS,
  STORE_PRIVATE_MAX,
  STORE_PRIVATE_NOTICES_MAX,
  STORE_RECORD_MAX_FILES,
  STORE_RECORDS_MAX,
  STORE_WAITS_MAX,
  type StoreRecord,
} from './store.ts';
import type { MemberId } from './names.ts';

export const STORE_PATHS = {
  list: '/machine/store/list',
  records: '/machine/store/records',
  bytes: '/machine/store/bytes/',
  presses: '/machine/store/presses',
  answers: '/machine/store/answers',
} as const;

/** A file's route, for its upload (PUT) and for a machine's fetch of a file a press names (GET). */
export function storeBytesPath(sha256: Hex64): string {
  if (!isHex64(sha256)) throw new TypeError('a file is named by its SHA-256, 64 lowercase hexadecimal digits');
  return `${STORE_PATHS.bytes}${sha256}`;
}

/** Each refusal of a store call, with the status it is answered under. */
export const STORE_REFUSALS = {
  'bad-shape': 400,
  'not-found': 404,
  'stale-link': 409,
  'stale-list': 409,
  'list-reused': 409,
  'not-wanted': 409,
  'too-large': 413,
  'hash-mismatch': 422,
} as const;
export type StoreRefused = { error: keyof typeof STORE_REFUSALS; message?: string };

/** How many records of private sessions waited for one set of owners, as a machine of before sent them in the records'
 * place. No machine makes one now (a private session's records are sent to its owners like any other's), and the hub
 * takes one from a machine of before and shows it to no one. */
export type StorePrivate = { owners: MemberId[]; count: number; notices: string[] };
/** How many things of a kind wait on one set of owners now. `count` is 1 or more: a set with
 * nothing waiting is not listed. */
export type StoreWaits = { owners: MemberId[]; count: number };
/**
 * A kind as it stands on the machine, on every list: whether it is on there, whether the machine is read-only, the
 * version of the kind's published set its door takes (null where the kind has none). A kind that is off sends an empty
 * list with `on: false`.
 *
 * `private` is always `[]` from a machine of now. The member stays because every hub deployed so far refuses a status
 * without it, and its guard still takes a count, since refusing one would refuse a machine of before its whole list.
 *
 * `waits` (H5): absent, the machine does not say, and the hub cannot tell what waits there; else at most
 * `STORE_WAITS_MAX` entries, no owner set twice, `[]` where nothing waits. A machine sends it only to a hub whose
 * welcome listed `store-waits` (relay.ts). A status that says off says no `waits`, as it names no record.
 */
export type StoreStatus = { on: boolean; readOnly: boolean; set: number | null; private: StorePrivate[]; waits?: StoreWaits[] };
export type StoreEntry = { id: string; digest: Hex64; whose: Hex64 };
/**
 * One stream of a kind kept by streams: the range of numbers the machine keeps, how many records lie in it, the digest
 * of exactly those numbers (`streamDigest`) and the digest of whose the stream is. A journal drops by age and not by
 * number, so neither a range nor a count says which records are kept; the digest does.
 *
 * The hub, for each stream: removes every record of a stream the list does not name, and every record below `from` or
 * above `to`; where `whose` is not its copies', stops serving them at once and wants all; where the digest of the
 * numbers it holds equals `digest`, wants nothing; where it holds `count` or more and the digests differ, drops the
 * stream's copy and wants all (`after: null`, `held: 0`); where it holds fewer, names the highest number it holds and
 * how many it holds up to it (`after`, `held`). The machine sends what lies above `after` when it counts `held` records
 * of its own up to there, and the whole stream when it does not. The hub keeps a record once by its number. A copy it
 * stopped serving for its owners is dropped, not kept aside, so the records sent again replace it; and the hub takes a
 * stream's record only where the digest of its envelope's `whose` is the entry's.
 */
export type StoreStream = { project: string; writer: string; whose: Hex64; from: number; to: number; count: number; digest: Hex64 };
type ListHead = { v: 1; link: number; list: number; kind: string; status: StoreStatus };
/** Every record the machine holds of one kind, from one whole read: a reader that failed or answered in part gives no
 * list. `list` rises within a link. A machine whose list would pass a bound sends none, never part of one. */
export type StoreList = (ListHead & { form: 'whole'; entries: StoreEntry[] }) | (ListHead & { form: 'streams'; streams: StoreStream[] });
export type StoreStreamWant = { project: string; writer: string; after: number | null; held: number };
type AnswerHead = { v: 1; link: number; list: number; kind: string };
export type StoreListAnswer = (AnswerHead & { form: 'whole'; want: string[] }) | (AnswerHead & { form: 'streams'; want: StoreStreamWant[] });

/** Records of one kind, in answer to the list they name; their sum within a call. A record over
 * `STORE_RECORD_MAX_BYTES` does not fail the call: it is answered `too-large` by itself. */
export type StoreRecordsCall = { v: 1; link: number; list: number; kind: string; records: StoreRecord[] };
/** A record taken, with the files of it the hub lacks at that moment; or not taken: sent under another digest than the
 * list gave, not named by the list, or too large. */
export type StoreRecordTaken = { id: string; taken: true; digest: Hex64; lacks: Hex64[] } | { id: string; taken: false; why: 'other-digest' | 'not-listed' | 'too-large' };
export type StoreRecordsAnswer = { v: 1; link: number; list: number; kind: string; records: StoreRecordTaken[] };
export type StoreBytesAnswer = { v: 1; sha256: Hex64; size: number };

/** The digest of the numbers a stream keeps: SHA-256, hexadecimal, of their canonical list in rising order. */
export function streamDigest(seqs: readonly number[]): Hex64 {
  return sha256Hex(canonicalize([...seqs].sort((a, b) => a - b)));
}

function isPrivate(value: unknown): value is StorePrivate {
  return exactly(value, ['owners', 'count', 'notices']) && isStoreOwners(value.owners) && isStoreCount(value.count, 1) && isListOf(value.notices, STORE_PRIVATE_NOTICES_MAX, isStoreKey, (id) => id);
}

function isWaits(value: unknown): value is StoreWaits {
  return exactly(value, ['owners', 'count']) && isStoreOwners(value.owners) && isStoreCount(value.count, 1);
}

export function isStoreStatus(value: unknown): value is StoreStatus {
  return (
    exactly(value, ['on', 'readOnly', 'set', 'private'], ['waits']) &&
    typeof value.on === 'boolean' &&
    typeof value.readOnly === 'boolean' &&
    (value.set === null || isStoreCount(value.set, 1)) &&
    isListOf(value.private, STORE_PRIVATE_MAX, isPrivate, (p) => p.owners.join(',')) &&
    (value.waits === undefined || (value.on && isListOf(value.waits, STORE_WAITS_MAX, isWaits, (w) => w.owners.join(','))))
  );
}

function isEntry(value: unknown): value is StoreEntry {
  return exactly(value, ['id', 'digest', 'whose']) && isStoreId(value.id) && isHex64(value.digest) && isHex64(value.whose);
}

const streamName = (value: { project: string; writer: string }) => `${value.project}\n${value.writer}`;

function isStream(value: unknown): value is StoreStream {
  if (!exactly(value, ['project', 'writer', 'whose', 'from', 'to', 'count', 'digest'])) return false;
  const { from, to, count } = value;
  // a range holds at most one record a number
  return isStreamName(value) && isHex64(value.whose) && isStoreCount(from, 1) && isStoreCount(to, from) && isStoreCount(count, 1) && count - 1 <= to - from && isHex64(value.digest);
}

const isHead = (value: Record<string, unknown>): boolean => value.v === 1 && isStoreCount(value.link, 1) && isStoreCount(value.list, 1) && isStoreKind(value.kind);

/** A list in either form. A kind that is off names nothing: `on: false` with a record or a stream says two things. */
export function isStoreList(value: unknown): value is StoreList {
  const head = ['v', 'link', 'list', 'kind', 'status', 'form'];
  let named: unknown[];
  if (exactly(value, [...head, 'entries'])) {
    const { entries } = value;
    if (value.form !== 'whole' || !isListOf(entries, STORE_LIST_MAX_ENTRIES, isEntry, (e) => e.id)) return false;
    named = entries;
  } else if (exactly(value, [...head, 'streams'])) {
    const { streams } = value;
    if (value.form !== 'streams' || !isListOf(streams, STORE_LIST_MAX_STREAMS, isStream, streamName)) return false;
    named = streams;
  } else {
    return false;
  }
  const { status } = value;
  return isHead(value) && isStoreStatus(status) && (status.on || named.length === 0);
}

/**
 * Whether `value`, as the JSON a call or an answer sends, is within `STORE_CALL_MAX_BYTES`. The guards hold a shape and
 * its counts; the bytes of a whole batch (records, presses, answers) are held here, by whoever builds one, and by the
 * hub where it reads a body.
 */
export const storeCallFits = (value: unknown): boolean => utf8(JSON.stringify(value)).length <= STORE_CALL_MAX_BYTES;

function isStreamWant(value: unknown): value is StoreStreamWant {
  if (!exactly(value, ['project', 'writer', 'after', 'held']) || !isStreamName(value)) return false;
  const { after, held } = value;
  if (!isStoreCount(held, 0)) return false;
  // nothing held where the whole stream is wanted; else at least the record at `after`, and at most one a number
  return after === null ? held === 0 : isStoreCount(after, 1) && held >= 1 && held <= after;
}

export function isStoreListAnswer(value: unknown): value is StoreListAnswer {
  if (!exactly(value, ['v', 'link', 'list', 'kind', 'form', 'want']) || !isHead(value)) return false;
  if (value.form === 'whole') return isListOf(value.want, STORE_LIST_MAX_ENTRIES, isStoreId, (id) => id);
  return value.form === 'streams' && isListOf(value.want, STORE_LIST_MAX_STREAMS, isStreamWant, streamName);
}

export function isStoreRecordsCall(value: unknown): value is StoreRecordsCall {
  if (!exactly(value, ['v', 'link', 'list', 'kind', 'records']) || !isHead(value)) return false;
  const { kind, records } = value;
  return isListOf(records, STORE_RECORDS_MAX, isStoreRecord, (r) => r.envelope.id) && records.length > 0 && records.every((r) => r.envelope.kind === kind);
}

function isRecordTaken(value: unknown): value is StoreRecordTaken {
  if (exactly(value, ['id', 'taken', 'digest', 'lacks'])) return value.taken === true && isStoreId(value.id) && isHex64(value.digest) && isListOf(value.lacks, STORE_RECORD_MAX_FILES, isHex64, (sha) => sha);
  return exactly(value, ['id', 'taken', 'why']) && value.taken === false && isStoreId(value.id) && (value.why === 'other-digest' || value.why === 'not-listed' || value.why === 'too-large');
}

export function isStoreRecordsAnswer(value: unknown): value is StoreRecordsAnswer {
  return exactly(value, ['v', 'link', 'list', 'kind', 'records']) && isHead(value) && isListOf(value.records, STORE_RECORDS_MAX, isRecordTaken, (r) => r.id);
}

export function isStoreBytesAnswer(value: unknown): value is StoreBytesAnswer {
  if (!exactly(value, ['v', 'sha256', 'size'])) return false;
  const { size } = value;
  return value.v === 1 && isHex64(value.sha256) && isStoreCount(size, 0) && size <= STORE_FILE_MAX_BYTES;
}

export function isStoreRefused(value: unknown): value is StoreRefused {
  if (!exactly(value, ['error'], ['message'])) return false;
  const { error, message } = value;
  return typeof error === 'string' && Object.keys(STORE_REFUSALS).includes(error) && (message === undefined || isStoreText(message, 512));
}
