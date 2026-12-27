// A kind's read as the hub is sent it (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1; H0's
// apps/org-protocol/src/store-sync.ts): each record in the form it goes in (a record over `STORE_RECORD_MAX_BYTES` as a
// stub), the list of them in either form, and which of them a list's answer wants. Pure: no call, no clock.
//
// A read gives a list only where every record holds its shape and the list holds H0's guard whole, its bounds among it
// (`isStoreList`): never part of one. A kind that says it is off sends its list empty whatever its read held, since H0
// refuses a list that says off and names a record.
import {
  isStoreList,
  isStoreOwners,
  isStoreRecord,
  isStoreStub,
  recordDigest,
  recordFits,
  storeCallFits,
  STORE_WAITS_MAX,
  streamDigest,
  whoseDigest,
  type StoreEntry,
  type StoreList,
  type StoreListAnswer,
  type StoreRecord,
  type StoreStatus,
  type StoreStream,
  type StoreStub,
  type StoreWaits,
} from 'org-protocol';
import type { KindRead, StoreKind } from './kind';

/** A list less what names its call (`v`, `link`, `list`): what is compared, held and sent again. */
export type ListBody = { kind: string; status: StoreStatus } & ({ form: 'whole'; entries: StoreEntry[] } | { form: 'streams'; streams: StoreStream[] });

/** A read made ready to send: its list, and its records as they go, in the kind's order. */
export type Prepared = { body: ListBody; records: StoreRecord[] };

/** The list a body makes under `link` and `list`. */
export const listOf = (body: ListBody, link: number, list: number): StoreList => ({ v: 1, link, list, ...body }) as StoreList;

/** A body with the read-only setting as it is now (the engine's, never the kind's). */
export const withReadOnly = (body: ListBody, readOnly: boolean): ListBody => ({ ...body, status: { ...body.status, readOnly } });

const streamName = (s: { project: string; writer: string }) => `${s.project}\n${s.writer}`;

/** The record as it is sent: itself, or, over `STORE_RECORD_MAX_BYTES`, its envelope with no file and the kind's stub. */
function sendable(kind: StoreKind, record: StoreRecord): StoreRecord | null {
  if (recordFits(record)) return record;
  const { title, state } = kind.stub(record);
  const stub: StoreStub = { stub: 'too-large', title, state };
  if (!isStoreStub(stub)) return null;
  return { envelope: { ...record.envelope, bytes: [] }, body: stub };
}

const entryOf = (record: StoreRecord): StoreEntry => ({ id: record.envelope.id, digest: recordDigest(record.envelope, record.body), whose: whoseDigest(record.envelope.whose) });

/**
 * A status's `waits` from a kind's tallies (H5's MS14): one entry an owner set, the tallies of one set summed, a set with
 * nothing waiting left out, in the order of the sets' names; none (undefined) past `STORE_WAITS_MAX` sets, or where a
 * set with something waiting is no owner set H0 takes (`isStoreOwners`: more than `STORE_OWNERS_MAX` among it), where the
 * kind cannot count whole and says nothing rather than part, and the list it rides stays one H0 takes.
 */
export function waitsOf(tallies: Iterable<StoreWaits>): StoreWaits[] | undefined {
  const sets = new Map<string, StoreWaits>();
  for (const { owners, count } of tallies) {
    if (count === 0) continue;
    if (!isStoreOwners(owners)) return undefined;
    const name = owners.join(',');
    const set = sets.get(name);
    sets.set(name, { owners, count: (set?.count ?? 0) + count });
  }
  if (sets.size > STORE_WAITS_MAX) return undefined;
  return [...sets.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, set]) => set);
}

/** A record as it goes and its entry, of each object once: a kind that gives the same object again (megabytes of words, of which one record moved) is not made to pay for its shape and digest again. */
const measured = new WeakMap<StoreRecord, { sent: StoreRecord; entry: StoreEntry }>();
function wholeOf(kind: StoreKind, record: StoreRecord): { sent: StoreRecord; entry: StoreEntry } | { error: string } {
  const known = measured.get(record);
  if (known !== undefined) return known;
  if (!isStoreRecord(record) || record.envelope.kind !== kind.name || record.envelope.stream !== undefined) return { error: 'a record out of shape' };
  const sent = sendable(kind, record);
  if (sent === null) return { error: 'a stub out of shape' };
  const made = { sent, entry: entryOf(sent) };
  measured.set(record, made);
  return made;
}

/** `read` made ready to send for `kind`, or why it makes no list (its shape, or a bound of H0's). */
export function prepare(kind: StoreKind, read: KindRead): Prepared | { error: string } {
  if (read.form !== kind.form) return { error: `a read of form ${read.form}` };
  // `waits` rides only a status that says on (H0 refuses one that says off and holds it), and is absent where the kind
  // gave none, so a list of before is the same bytes
  const waits = read.status.on && read.status.waits !== undefined ? { waits: read.status.waits } : {};
  // `private`, the count of a private session's things, is always empty: every record is sent to its owners. A hub of any
  // build so far refuses a status without the member (`isStoreStatus`), so it stays on the wire
  const status: StoreStatus = { on: read.status.on, readOnly: false, set: read.status.set, private: [], ...waits };
  const records: StoreRecord[] = [];
  let body: ListBody;
  if (read.form === 'whole') {
    const entries: StoreEntry[] = [];
    if (status.on) {
      for (const record of read.records) {
        const made = wholeOf(kind, record);
        if ('error' in made) return made;
        records.push(made.sent);
        entries.push(made.entry);
      }
    }
    body = { kind: kind.name, status, form: 'whole', entries };
  } else {
    const streams: StoreStream[] = [];
    if (status.on) {
      for (const stream of read.streams) {
        if (stream.records.length === 0) continue; // a stream with nothing kept is left out (H0)
        const whose = whoseDigest(stream.whose);
        const seqs: number[] = [];
        for (const record of stream.records) {
          const at = record.envelope?.stream;
          if (!isStoreRecord(record) || record.envelope.kind !== kind.name || at === undefined || at.project !== stream.project || at.writer !== stream.writer || whoseDigest(record.envelope.whose) !== whose) {
            return { error: 'a record out of shape' };
          }
          const sent = sendable(kind, record);
          if (sent === null) return { error: 'a stub out of shape' };
          records.push(sent);
          seqs.push(at.seq);
        }
        if (new Set(seqs).size !== seqs.length) return { error: 'a stream naming one number twice' };
        streams.push({ project: stream.project, writer: stream.writer, whose, from: Math.min(...seqs), to: Math.max(...seqs), count: seqs.length, digest: streamDigest(seqs) });
      }
    }
    body = { kind: kind.name, status, form: 'streams', streams };
  }
  // a records call names each record once (H0's guard of the call): two streams' records under one id would make a
  // batch the hub refuses whole
  if (new Set(records.map((r) => r.envelope.id)).size !== records.length) return { error: 'two records under one id' };
  const list = listOf(body, 1, 1);
  if (!isStoreList(list) || !storeCallFits(list)) return { error: 'a list past its bounds or out of shape' };
  return { body, records };
}

/**
 * Whether a list's answer is the answer to `list`: its link, its number, its kind and form, and wants among its entries.
 * A stream's want is held to the entry it answers, which H0's guard cannot see: the hub holds fewer than `count` of the
 * stream, `after` is a number within the entry's range, and `held` records fit between `from` and `after`.
 */
export function answers(answer: StoreListAnswer, list: StoreList): boolean {
  if (answer.link !== list.link || answer.list !== list.list || answer.kind !== list.kind || answer.form !== list.form) return false;
  if (answer.form === 'whole' && list.form === 'whole') {
    const ids = new Set(list.entries.map((e) => e.id));
    return answer.want.every((id) => ids.has(id));
  }
  if (answer.form === 'streams' && list.form === 'streams') {
    const named = new Map(list.streams.map((s) => [streamName(s), s]));
    return answer.want.every((want) => {
      const entry = named.get(streamName(want));
      if (entry === undefined) return false;
      if (want.after === null) return want.held === 0;
      return want.after >= entry.from && want.after <= entry.to && want.held >= 1 && want.held < entry.count && want.held <= want.after - entry.from + 1;
    });
  }
  return false;
}

/**
 * The records an answer wants, in the kind's order. A whole list's want names records by id. A stream's names what lies
 * above `after` where the machine counts `held` records of its own up to it, else the whole stream (H0).
 */
export function wanted(prepared: Prepared, answer: StoreListAnswer): StoreRecord[] {
  if (answer.form === 'whole') {
    const ids = new Set(answer.want);
    return prepared.records.filter((r) => ids.has(r.envelope.id));
  }
  const wants = new Map(answer.want.map((w) => [streamName(w), w]));
  const counted = new Map<string, number>();
  for (const record of prepared.records) {
    const at = record.envelope.stream!;
    const want = wants.get(streamName(at));
    if (want !== undefined && want.after !== null && at.seq <= want.after) counted.set(streamName(at), (counted.get(streamName(at)) ?? 0) + 1);
  }
  return prepared.records.filter((record) => {
    const at = record.envelope.stream!;
    const want = wants.get(streamName(at));
    if (want === undefined) return false;
    if (want.after === null || counted.get(streamName(at)) !== want.held) return true;
    return at.seq > want.after;
  });
}
