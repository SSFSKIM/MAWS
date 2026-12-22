// The hosted store's record (Z1 of docs/doperpowers/specs/2026-12-03-hosted-store-design.md; its execution document,
// docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, Interfaces). For each machine the hub keeps a copy of
// the machine's records, each an envelope and a body. The envelope is the part the hub reads: the kind, the id, whose
// the record is, when it lapses, the files it names and a notice it may ask for. The body is the kind's own shape,
// which the hub stores and serves and never reads, and so is no shape of this package's. The digest is of the two
// together, so a change of whose a record is, with no change of its text, is still a change.
//
// Every guard here and in the store's other modules (store-sync.ts, store-press.ts, store-answer.ts) holds a shape to
// its exact keys: the hub and each machine are built apart, and a key one of them passed over would mean two things.
import { canonicalize } from './canonical.ts';
import { isIsoMillis, isMemberId, type MemberId } from './names.ts';
import { sha256Hex } from './sha256.ts';
import { canonicalBytes, exactly, isHex64, isJsonObject, isListOf, isStoreCount, isStoreText, writable, type Hex64 } from './store-shape.ts';

export { isHex64, isJsonObject, type Hex64 } from './store-shape.ts';

/** The kinds the store carries today. A kind is a name of this grammar, so another joins without a change here. */
export const STORE_KINDS = { task: 'task', question: 'question', message: 'message' } as const;

/** What a push subscription says it reads, in the list its service worker gives (a name a payload, as RL1's are). */
export const PUSH_CAPABILITIES = { storeNotice: 'store-notice' } as const;

/** One JSON call or answer of a machine: what the hub allows a signed org state, and RL1 a frame. */
export const STORE_CALL_MAX_BYTES = 1024 * 1024;
/** `recordBytes` of the largest record sent whole; a larger one arrives as a stub. Half a call, a sixteenth of a row. */
export const STORE_RECORD_MAX_BYTES = 512 * 1024;
/** The entries of the largest whole list, and the streams of the largest stream list: each within a call. */
export const STORE_LIST_MAX_ENTRIES = 2500;
export const STORE_LIST_MAX_STREAMS = 2000;
/** The records of one records call, and the answers of one answers call. */
export const STORE_RECORDS_MAX = 64;
export const STORE_RECORD_MAX_FILES = 64;
/** The board's own bound on a video. */
export const STORE_FILE_MAX_BYTES = 64 * 1024 * 1024;
/** A session's owners. */
export const STORE_OWNERS_MAX = 64;
/** The bounds on a status's private counts, which only a machine of before sends (`StorePrivate`, store-sync.ts). */
export const STORE_PRIVATE_MAX = 16;
export const STORE_PRIVATE_NOTICES_MAX = 32;
/** The owner sets one status's `waits` counts apart (store-sync.ts). */
export const STORE_WAITS_MAX = 64;
/** The hosted site's hosts a hub names. */
export const STORE_SITES_MAX = 8;
/** The UTF-8 length of the largest press's canonical text, and what one may hold. */
export const STORE_PRESS_MAX_BYTES = 256 * 1024;
export const STORE_PRESS_MAX_LINES = 50;
export const STORE_PRESS_MAX_FILES = 32;
/** The canonical text of the largest receipt, or verdict. */
export const STORE_ANSWER_MAX_BYTES = 64 * 1024;
/** How long ago a press may have been signed, and the longest a certificate holds. */
export const STORE_PRESS_MAX_AGE_MS = 30 * 86_400_000;
export const STORE_CERT_MAX_MS = STORE_PRESS_MAX_AGE_MS;
/** How far ahead of a verifier's clock a press may be signed: the endpoint's minute (`FRESH_MS`). */
export const STORE_CLOCK_MS = 60_000;

export type StoreWhose = { of: 'machine' } | { of: 'session'; session: string; project: string | null; owners: MemberId[] };
export type StoreBytes = { sha256: Hex64; size: number; type: string };
/** `alias`: who a notice is from where the Mac's name does not say: a message's thread, as it was named when it wrote. */
export type StoreNotice = { id: string; line: string; alias?: string };
export type StoreStreamAt = { project: string; writer: string; seq: number };
export type StoreEnvelope = {
  v: 1;
  kind: string;
  /** Unique among the machine's records of the kind. */
  id: string;
  /** On a record of a kind kept by streams, and only there: where it sits. */
  stream?: StoreStreamAt;
  whose: StoreWhose;
  /** When the hub removes the record by its own clock; null where the machine cannot say. */
  lapses: string | null;
  bytes: StoreBytes[];
  notice?: StoreNotice;
};
/** The kind's own shape: stored, served, never read here. */
export type StoreBody = Record<string, unknown>;
export type StoreRecord = { envelope: StoreEnvelope; body: StoreBody };
/** The body of a record too large to send: what a page can still say of it. No act is offered on one. */
export type StoreStub = { stub: 'too-large'; title: string; state: string };

type Fields = Record<string, unknown>;

export const isStoreKind = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(value);
export const isStoreId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:~/@-]{0,199}$/.test(value);
/** A press's key, a line's, most notices' id: the sheet's key grammar, which a UUID fits. */
export const isStoreKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(value);
/** A notice's id: a key, or a sheet's question id (the composite's H4, "A notice's id, for the build"). The question's
 * id is sminos's own grammar (MAWS's `ID`, `src/shared/sheet/read.ts`), so a question's notice is its own id. */
export const isStoreNoticeId = (value: unknown): value is string => isStoreKey(value) || (typeof value === 'string' && /^q[1-9][0-9]{0,8}$/.test(value));

/**
 * A session, a project or a writer as the store names one: the characters ids and writers are made of, so a list's
 * length in characters is its length in bytes and every name is one RFC 8785 can write.
 */
export const isStoreName = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max && /^[A-Za-z0-9._:~/@-]+$/.test(value);

/** Member ids, sorted and none twice, at least one and at most `STORE_OWNERS_MAX`. */
export function isStoreOwners(value: unknown): value is MemberId[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > STORE_OWNERS_MAX) return false;
  return value.every((m, i) => typeof m === 'string' && isMemberId(m) && (i === 0 || (value[i - 1] as string) < m));
}

export function isStoreWhose(value: unknown): value is StoreWhose {
  if (exactly(value, ['of']) && value.of === 'machine') return true;
  return (
    exactly(value, ['of', 'session', 'project', 'owners']) &&
    value.of === 'session' &&
    isStoreName(value.session, 128) &&
    (value.project === null || isStoreName(value.project, 64)) &&
    isStoreOwners(value.owners)
  );
}

const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/;

export function isStoreBytes(value: unknown): value is StoreBytes {
  if (!exactly(value, ['sha256', 'size', 'type'])) return false;
  const { sha256, size, type } = value;
  return isHex64(sha256) && isStoreCount(size, 0) && size <= STORE_FILE_MAX_BYTES && typeof type === 'string' && MEDIA_TYPE.test(type);
}

export function isStoreNotice(value: unknown): value is StoreNotice {
  return exactly(value, ['id', 'line'], ['alias']) && isStoreNoticeId(value.id) && isStoreText(value.line, 240) && (value.alias === undefined || isStoreText(value.alias, 64));
}

/** A stream: a writer in a project, since a writer's numbers start again in another project. */
export const isStreamName = (value: Fields): boolean => isStoreName(value.project, 64) && isStoreName(value.writer, 160);

function isStreamAt(value: unknown): value is StoreStreamAt {
  return exactly(value, ['project', 'writer', 'seq']) && isStreamName(value) && isStoreCount(value.seq, 1);
}

export function isStoreEnvelope(value: unknown): value is StoreEnvelope {
  return (
    exactly(value, ['v', 'kind', 'id', 'whose', 'lapses', 'bytes'], ['stream', 'notice']) &&
    value.v === 1 &&
    isStoreKind(value.kind) &&
    isStoreId(value.id) &&
    (value.stream === undefined || isStreamAt(value.stream)) &&
    isStoreWhose(value.whose) &&
    (value.lapses === null || isIsoMillis(value.lapses)) &&
    isListOf(value.bytes, STORE_RECORD_MAX_FILES, isStoreBytes, (b) => b.sha256) &&
    (value.notice === undefined || isStoreNotice(value.notice)) &&
    writable(value)
  );
}

export const isStoreBody = (value: unknown): value is StoreBody => isJsonObject(value);

/** An envelope and a body, whatever their size: `recordFits` says whether a record is one the hub takes whole. */
export function isStoreRecord(value: unknown): value is StoreRecord {
  return exactly(value, ['envelope', 'body']) && isStoreEnvelope(value.envelope) && isStoreBody(value.body);
}

/** Whether a record is within `STORE_RECORD_MAX_BYTES`. A machine sends a larger one as a stub; the hub answers one
 * that came anyway `too-large`, by itself, and takes the rest of its call. */
export const recordFits = (record: StoreRecord): boolean => recordBytes(record.envelope, record.body) <= STORE_RECORD_MAX_BYTES;

export function isStoreStub(value: unknown): value is StoreStub {
  return exactly(value, ['stub', 'title', 'state']) && value.stub === 'too-large' && isStoreText(value.title, 240) && isStoreText(value.state, 64);
}

/** A record's digest: SHA-256, hexadecimal, of the canonical `{ body, envelope }`. Synchronous, so a list of thousands
 * is digested in one pass. Throws a TypeError for a record RFC 8785 cannot write. */
export function recordDigest(envelope: StoreEnvelope, body: StoreBody): Hex64 {
  return sha256Hex(canonicalize({ body, envelope }));
}

/** The UTF-8 length of the text `recordDigest` hashes: what `STORE_RECORD_MAX_BYTES` bounds. */
export function recordBytes(envelope: StoreEnvelope, body: StoreBody): number {
  return canonicalBytes({ body, envelope });
}

/** The digest of whose a record is, as a list names it beside the record's own. */
export function whoseDigest(whose: StoreWhose): Hex64 {
  return sha256Hex(canonicalize(whose));
}
