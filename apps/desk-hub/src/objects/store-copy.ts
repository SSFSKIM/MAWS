// The hosted store's copy of one machine, as its `Store` object keeps it (objects/store.ts; the transitions are
// docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1). Every method here is one synchronous step over the
// object's SQLite storage: nothing awaits between what it reads and what it writes, so each step is the moment its
// transition happens. The bucket, the relay and the clock are the object's; this module only decides.
//
// For each kind the copy holds the machine's latest list (its entries, or its streams) and, for each record, at most
// two copies: the held one (slot 0), which is either shown, whole, and what a member reads, or erased (its id, digest,
// whose digest and stream number, nothing of its text), and the arriving one (slot 1), taken under the latest list's
// digest and still waiting for a file. A record is shown only once every file it names is held; until then the shown
// copy before it stands, or none.
//
// A file's row says whether its bytes are arriving (admitted, not yet confirmed), held, or leaving (being deleted from
// the bucket: a step marks it, the object deletes it, a step removes the row). Which copies name a file is `names`;
// `unnamed` is when the last of them stopped naming it, from which it is kept a day.
import {
  canonicalize,
  recordDigest,
  recordFits,
  sha256Hex,
  STORE_FILE_MAX_BYTES,
  streamDigest,
  whoseDigest,
  type Hex64,
  type StoreList,
  type StoreListAnswer,
  type StoreRecordsAnswer,
  type StoreRecordsCall,
} from 'org-protocol';
import { DAY_MS, SILENCE_MS } from './store-times';

/** The `Store` object of a machine: its ref under the org, beside the relay's (`<org>:ref:<ref>`). Here, and exported
 * again by store.ts, so the relay can name it without importing the object that imports the relay. */
export const storeObjectName = (org: string, ref: string) => `${org}:store:${ref}`;
/** Where a machine's file lives in the bucket: under the org and the ref, by its SHA-256. */
export const storeBytesKey = (org: string, ref: string, sha256: Hex64) => `${org}/${ref}/${sha256}`;


/** What a step answers: a value, or a refusal the Worker gives the status `STORE_REFUSALS` names. */
export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; message?: string; detail?: string };

const ok = <T>(value: T): Answer<T> => ({ ok: true, value });
const refused = (error: string, message?: string): Answer<never> => ({ ok: false, error, ...(message ? { message } : {}) });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lists (
  kind TEXT PRIMARY KEY, link INTEGER NOT NULL, list INTEGER NOT NULL, digest TEXT NOT NULL, form TEXT NOT NULL,
  status TEXT NOT NULL, listed INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries (kind TEXT NOT NULL, id TEXT NOT NULL, digest TEXT NOT NULL, whose TEXT NOT NULL, PRIMARY KEY (kind, id));
CREATE TABLE IF NOT EXISTS streams (
  kind TEXT NOT NULL, project TEXT NOT NULL, writer TEXT NOT NULL, whose TEXT NOT NULL, low INTEGER NOT NULL,
  high INTEGER NOT NULL, count INTEGER NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (kind, project, writer));
CREATE TABLE IF NOT EXISTS records (
  kind TEXT NOT NULL, id TEXT NOT NULL, slot INTEGER NOT NULL, erased INTEGER NOT NULL, digest TEXT NOT NULL,
  whose TEXT NOT NULL, project TEXT, writer TEXT, seq INTEGER, lapses INTEGER, envelope TEXT, body TEXT,
  PRIMARY KEY (kind, id, slot));
CREATE INDEX IF NOT EXISTS records_lapses ON records (lapses) WHERE erased = 0;
CREATE INDEX IF NOT EXISTS records_seq ON records (kind, project, writer, seq);
CREATE TABLE IF NOT EXISTS names (
  sha256 TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, slot INTEGER NOT NULL, size INTEGER NOT NULL,
  PRIMARY KEY (sha256, kind, id, slot));
CREATE INDEX IF NOT EXISTS names_copy ON names (kind, id, slot);
CREATE TABLE IF NOT EXISTS files (sha256 TEXT PRIMARY KEY, state TEXT NOT NULL, size INTEGER, unnamed INTEGER);
`;

/** The held copy of a record (shown or erased), and the arriving one. */



/** What a seam reads of the copy (the suites' Store). */
export type CopyView = {
  lists: Array<{ kind: string; link: number; list: number; form: string; listed: number }>;
  records: Array<{ kind: string; id: string; state: 'shown' | 'erased' | 'arriving'; digest: string; seq: number | null }>;
  files: Array<{ sha256: string; state: string; size: number | null; unnamed: number | null }>;
  maxLink: number | null;
  heard: number | null;
  silent: number | null;
  rows: number;
};

export class StoreCopy {
  constructor(private readonly storage: DurableObjectStorage) {
    this.migrate();
  }

  migrate(): void {
    this.storage.sql.exec(SCHEMA);
  }

  hear(now: number): void {
    this.storage.kv.put('heard', now);
  }

  holdsList(): boolean {
    return false;
  }

  due(now: number): void {
    void now;
  }

  takeList(list: StoreList, now: number): Answer<StoreListAnswer> {
    void [list, now, canonicalize, sha256Hex, streamDigest, DAY_MS, SILENCE_MS];
    return refused('stale-link', 'not built');
  }

  takeRecords(call: StoreRecordsCall, now: number): Answer<StoreRecordsAnswer> {
    void [call, now, recordDigest, recordFits, whoseDigest, STORE_FILE_MAX_BYTES];
    return refused('stale-list', 'not built');
  }

  admit(sha: Hex64, length: number | null): Answer<true> {
    void [sha, length, ok];
    return refused('not-wanted', 'not built');
  }

  held(sha: Hex64, size: number, now: number): boolean {
    void [sha, size, now];
    return false;
  }

  leaving(shas?: readonly string[]): string[] {
    void shas;
    return [];
  }

  left(shas: readonly string[]): void {
    void shas;
  }

  collect(now: number): string[] {
    void now;
    return [];
  }

  nextDue(now: number, canDelete: boolean): number | null {
    void [now, canDelete];
    return null;
  }

  view(): CopyView {
    return { lists: [], records: [], files: [], maxLink: null, heard: null, silent: null, rows: 0 };
  }
}
