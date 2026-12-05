// The page's copy of the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4): the machines, each
// machine's index and the records it names, and the fates of the member's presses, held in memory only and read again
// at every start. Nothing of a record is kept in the browser's storage: removing a device must leave nothing of the store
// on it, and a record cached on a phone would outlive the session that could read it.
//
// It is reconciled against the index, by digest, as H1 has a page do it (store-member.ts's header): what the index names
// and the copy lacks, or holds under another digest, is read; what the index no longer names is dropped. A kind kept by
// streams is held stream by stream, and a stream is current when `shownStreamDigest` of the records held up to its `to`
// is the index's digest (H1 as it landed, 11): one that is not after reading what lies above the highest number held is
// read again from its start, since the hub takes a replacement at a number it holds. The feed's frames only say when:
// a machine's index is read again on its `store` frame, a press's fate on its `press` frame, everything on connecting
// and every two minutes whatever the feed says.
//
// A press's fate is the summary's while it is open (`waiting`, `handed`); once answered it is read by its key, and read
// again whenever the summary's `parts` rises past what was read (H1 as it landed, 3 to 5).
import {
  isStoreFeedFrame,
  shownStreamDigest,
  STORE_RECORDS_MAX,
  storeFilePath,
  type Hex64,
  type PressFate,
  type StoreIndex,
  type StoreIndexKind,
  type StoreIndexStream,
  type StorePressSummary,
  type StorePressView,
  type StoreRead,
} from 'org-protocol';
import { AccessEnded, StoreRefused, type FeedSocket, type StoreClient } from './client';

export type MachineCopy = { ref: string; name: string; store: boolean; heard: string | null; silent: boolean; kinds: StoreIndexKind[]; presses: StorePressSummary[] };

export interface StoreCopy {
  machines(): MachineCopy[];
  /** Whole kinds; a stream kind's records come stream by stream, in rising number (by stream is FV4's to add). */
  records(machine: string, kind: string): StoreRead[];
  fate(machine: string, key: string): PressFate | null;
  bytesUrl(machine: string, kind: string, record: string, sha256: Hex64): string;
  subscribe(changed: () => void): () => void;
}

/** How often everything is read again, whatever the feed says. */
export const RE_READ_MS = 120_000;
/** The first wait before the feed is opened again after it dropped; it doubles to `FEED_RETRY_MAX_MS`. */
export const FEED_RETRY_MS = 2_000;
const FEED_RETRY_MAX_MS = 60_000;
/** The feed's close when what admitted it ended (H1's M2). */
export const FEED_ENDED = 4403;

type Held = {
  machine: { ref: string; name: string; store: boolean };
  index: StoreIndex | null;
  /** By kind, by record id. */
  whole: Map<string, Map<string, StoreRead>>;
  /** By kind, by stream (`project\nwriter`), by number. */
  streams: Map<string, Map<string, Map<number, StoreRead>>>;
  /** Presses' fates as read or answered, with the `parts` they hold and when they were noted (`#tick`). */
  fates: Map<string, { fate: PressFate; parts: number; tick: number }>;
};

export type CopyOptions = {
  /** The feed closed `4403`: what admitted it ended, which the page reads as a session that ended. */
  ended?: () => void;
  reReadMs?: number;
  feedRetryMs?: number;
  log?: (line: string, error?: unknown) => void;
};

const streamName = (s: { project: string; writer: string }) => `${s.project}\n${s.writer}`;
/** A fate only moves forward, so of two the later is the one further on. */
const RANK = { waiting: 0, handed: 1, answered: 2 } as const;
const partsOf = (fate: PressFate) => (fate.state !== 'answered' ? 0 : 'verdicts' in fate ? 1 + Object.keys(fate.verdicts).length : 1);

export class LiveCopy implements StoreCopy {
  #held = new Map<string, Held>();
  #order: string[] = [];
  #listeners = new Set<() => void>();
  #snapshot: MachineCopy[] = [];
  #records = new Map<string, StoreRead[]>();
  /** Raised at every stop: a read that began before it writes nothing after it. */
  #generation = 0;
  #running = false;
  #socket: FeedSocket | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #retryMs: number;
  /** One read a machine at a time; a request made meanwhile runs once more after it. */
  #reading = new Map<string, { again: boolean; done: Promise<void> }>();
  /** Counts each fate noted, so an index read before a fate was noted does not drop it. */
  #tick = 0;
  /** The feed dropped, or did not open, and waits to be opened again: the page says it is not connected. */
  #down = false;

  constructor(
    private readonly client: StoreClient,
    private readonly options: CopyOptions = {},
  ) {
    this.#retryMs = options.feedRetryMs ?? FEED_RETRY_MS;
  }

  // ---- What a view reads -------------------------------------------------------------------------------------------

  machines = (): MachineCopy[] => this.#snapshot;

  records = (machine: string, kind: string): StoreRead[] => {
    const name = `${machine}\n${kind}`;
    let records = this.#records.get(name);
    if (records === undefined) {
      const held = this.#held.get(machine);
      const whole = held?.whole.get(kind);
      const streams = held?.streams.get(kind);
      records = whole ? [...whole.values()] : streams ? [...streams.values()].flatMap((s) => [...s.entries()].sort(([a], [b]) => a - b).map(([, r]) => r)) : [];
      this.#records.set(name, records);
    }
    return records;
  };

  fate = (machine: string, key: string): PressFate | null => {
    const held = this.#held.get(machine);
    const summary = held?.index?.presses.find((p) => p.key === key);
    const read = held?.fates.get(key);
    if (read !== undefined && (summary === undefined || RANK[read.fate.state] >= RANK[summary.state])) return read.fate;
    if (summary !== undefined && summary.state !== 'answered') return { key, state: summary.state };
    // Answered by the summary and not read yet: what was read last stands until the answer is.
    return read?.fate ?? null;
  };

  /** Whether the feed is down and waiting to be opened again (the shell's Band); not while it first opens. */
  feedDown = (): boolean => this.#down;

  bytesUrl = (machine: string, kind: string, record: string, sha256: Hex64): string => storeFilePath(machine, sha256, { kind, record });

  subscribe = (changed: () => void): (() => void) => {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  };

  // ---- Its life ----------------------------------------------------------------------------------------------------

  /** Opens the feed, reads everything, and every `RE_READ_MS` again. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#timer = setInterval(() => void this.refresh(), this.options.reReadMs ?? RE_READ_MS);
    void this.#connect();
  }

  /** Closes the feed and empties the copy: what a lost session shows is nothing of the store. */
  stop(): void {
    this.#running = false;
    this.#generation++;
    if (this.#timer !== null) clearInterval(this.#timer);
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#timer = this.#retry = null;
    const feed = this.#socket;
    this.#socket = null;
    feed?.close();
    this.#held.clear();
    this.#order = [];
    this.#reading.clear();
    this.#down = false;
    this.#publish();
  }

  /** Reads the machines, then each machine's index and what it names. A read that fails leaves the copy as it was. */
  async refresh(): Promise<void> {
    const generation = this.#generation;
    let answer;
    try {
      answer = await this.client.machines();
    } catch (error) {
      return this.#failed('reading the machines', error);
    }
    if (generation !== this.#generation) return;
    const named = new Set(answer.machines.map((m) => m.ref));
    for (const ref of [...this.#held.keys()]) if (!named.has(ref)) this.#held.delete(ref);
    for (const machine of answer.machines) {
      const held = this.#held.get(machine.ref);
      if (held) held.machine = machine;
      else this.#held.set(machine.ref, { machine, index: null, whole: new Map(), streams: new Map(), fates: new Map() });
    }
    this.#order = answer.machines.map((m) => m.ref);
    this.#publish();
    // A machine the hub has never answered a store call holds no copy to read.
    await Promise.all(answer.machines.filter((m) => m.store).map((m) => this.readMachine(m.ref)));
  }

  /** Reads one machine's index and reconciles its records and its presses against it. */
  readMachine(ref: string): Promise<void> {
    const running = this.#reading.get(ref);
    if (running) {
      running.again = true;
      return running.done;
    }
    const entry = { again: false, done: Promise.resolve() };
    entry.done = (async () => {
      try {
        do {
          entry.again = false;
          await this.#readMachine(ref);
        } while (entry.again);
      } finally {
        if (this.#reading.get(ref) === entry) this.#reading.delete(ref);
      }
    })();
    this.#reading.set(ref, entry);
    return entry.done;
  }

  /** Reads one press's fate by its key. */
  async readFate(ref: string, key: string): Promise<void> {
    const generation = this.#generation;
    try {
      const view = await this.client.fate(ref, key);
      if (generation === this.#generation) this.noteFate(ref, view);
    } catch (error) {
      this.#failed(`reading the fate of ${key}`, error);
    }
  }

  /** A fate the page was answered (a press it sent, a cancel, a fate read by its key). */
  noteFate(ref: string, view: StorePressView): void {
    if (!this.#running) return;
    let held = this.#held.get(ref);
    if (held === undefined) {
      // Pressed before the copy read its machines: held until they are read, which keeps or drops it.
      held = { machine: { ref, name: ref, store: true }, index: null, whole: new Map(), streams: new Map(), fates: new Map() };
      this.#held.set(ref, held);
    }
    held.fates.set(view.fate.key, { fate: view.fate, parts: partsOf(view.fate), tick: ++this.#tick });
    this.#publish();
  }

  // ---- Reading -----------------------------------------------------------------------------------------------------

  async #readMachine(ref: string): Promise<void> {
    const generation = this.#generation;
    const live = () => generation === this.#generation && this.#held.has(ref);
    const since = this.#tick;
    let index: StoreIndex;
    try {
      index = await this.client.index(ref);
    } catch (error) {
      // A machine that left the org is no longer the member's to read: nothing of it is kept.
      if (error instanceof StoreRefused && error.error === 'not-found' && live()) {
        const held = this.#held.get(ref)!;
        Object.assign(held, { index: null, whole: new Map(), streams: new Map(), fates: new Map() });
        this.#publish();
        return;
      }
      return this.#failed(`reading ${ref}'s index`, error);
    }
    if (!live()) return;
    const held = this.#held.get(ref)!;
    held.index = index;
    const kinds = new Set(index.kinds.map((k) => k.kind));
    for (const kind of [...held.whole.keys()]) if (!kinds.has(kind) || index.kinds.find((k) => k.kind === kind)!.form !== 'whole') held.whole.delete(kind);
    for (const kind of [...held.streams.keys()]) if (!kinds.has(kind) || index.kinds.find((k) => k.kind === kind)!.form !== 'streams') held.streams.delete(kind);
    this.#publish();
    try {
      for (const kind of index.kinds) {
        if (kind.form === 'whole') await this.#readWhole(ref, kind, live);
        else await this.#readStreams(ref, kind, live);
        if (!live()) return;
        this.#publish();
      }
      await this.#readFates(ref, index.presses, since, live);
    } catch (error) {
      return this.#failed(`reading ${ref}'s records`, error);
    }
    if (live()) this.#publish();
  }

  async #readWhole(ref: string, kind: Extract<StoreIndexKind, { form: 'whole' }>, live: () => boolean): Promise<void> {
    const held = this.#held.get(ref)!;
    const records = held.whole.get(kind.kind) ?? new Map<string, StoreRead>();
    held.whole.set(kind.kind, records);
    const named = new Map(kind.records.map((r) => [r.id, r.digest]));
    for (const id of [...records.keys()]) if (!named.has(id)) records.delete(id);
    let lacking = [...named].filter(([id, digest]) => records.get(id)?.digest !== digest).map(([id]) => id);
    while (lacking.length > 0) {
      const asked = lacking.slice(0, STORE_RECORDS_MAX);
      const answer = await this.client.records(ref, kind.kind, asked);
      if (!live()) return;
      for (const read of answer.records) records.set(read.envelope.id, read);
      // An id in neither list is one the member may no longer read: it is gone.
      const answered = new Set([...answer.records.map((r) => r.envelope.id), ...answer.rest]);
      for (const id of asked) if (!answered.has(id)) records.delete(id);
      const rest = answer.records.length === 0 ? [] : answer.rest;
      lacking = [...rest, ...lacking.slice(STORE_RECORDS_MAX)];
    }
  }

  async #readStreams(ref: string, kind: Extract<StoreIndexKind, { form: 'streams' }>, live: () => boolean): Promise<void> {
    const held = this.#held.get(ref)!;
    const streams = held.streams.get(kind.kind) ?? new Map<string, Map<number, StoreRead>>();
    held.streams.set(kind.kind, streams);
    const named = new Set(kind.streams.map(streamName));
    for (const name of [...streams.keys()]) if (!named.has(name)) streams.delete(name);
    for (const stream of kind.streams) {
      const records = streams.get(streamName(stream)) ?? new Map<number, StoreRead>();
      streams.set(streamName(stream), records);
      // What lies outside the index's range is no longer shown: a tail deleted, or moved to another owner set, would
      // otherwise stay behind a prefix that still matches.
      pruned(records, stream);
      if (current(records, stream)) continue;
      const hadSome = records.size > 0;
      const highest = Math.max(0, ...records.keys());
      if (highest < stream.to) await this.#readStream(ref, kind.kind, stream, highest, records, live);
      if (!live() || !hadSome || current(pruned(records, stream), stream)) continue;
      // A record replaced at a number already held, or one the stream no longer shows: read it whole again.
      records.clear();
      await this.#readStream(ref, kind.kind, stream, 0, records, live);
      pruned(records, stream);
    }
  }

  async #readStream(ref: string, kind: string, stream: StoreIndexStream, after: number, records: Map<number, StoreRead>, live: () => boolean): Promise<void> {
    for (let more = true; more; ) {
      const answer = await this.client.stream(ref, { kind, project: stream.project, writer: stream.writer, after });
      if (!live()) return;
      for (const read of answer.records) {
        const seq = read.envelope.stream?.seq;
        if (seq !== undefined) records.set(seq, read);
        after = Math.max(after, seq ?? after);
      }
      more = answer.more && answer.records.length > 0;
    }
  }

  /** Drops the fates of presses the index no longer names (but one noted since it was asked for), and reads each answered
   * press whose `parts` rose past what was read. */
  async #readFates(ref: string, presses: StorePressSummary[], since: number, live: () => boolean): Promise<void> {
    const held = this.#held.get(ref)!;
    const keys = new Set(presses.map((p) => p.key));
    for (const [key, read] of [...held.fates]) if (!keys.has(key) && read.tick <= since) held.fates.delete(key);
    for (const summary of presses) {
      if (summary.state !== 'answered' || (held.fates.get(summary.key)?.parts ?? -1) >= summary.parts) continue;
      const view = await this.client.fate(ref, summary.key);
      if (!live()) return;
      held.fates.set(summary.key, { fate: view.fate, parts: partsOf(view.fate), tick: ++this.#tick });
    }
  }

  // ---- The feed ----------------------------------------------------------------------------------------------------

  async #connect(): Promise<void> {
    const generation = this.#generation;
    let feed: FeedSocket;
    try {
      feed = await this.client.feed();
    } catch (error) {
      if (generation === this.#generation) this.#reconnect('opening the feed', error);
      return;
    }
    if (generation !== this.#generation || !this.#running) return feed.close();
    this.#socket = feed;
    this.#retryMs = this.options.feedRetryMs ?? FEED_RETRY_MS;
    this.#feedState(false);
    feed.listen({
      message: (text) => this.#frame(text),
      closed: (code) => {
        if (this.#socket !== feed) return;
        this.#socket = null;
        if (code === FEED_ENDED) this.options.ended?.();
        else this.#reconnect(`the feed closed ${code}`);
      },
    });
    await this.refresh();
  }

  #reconnect(why: string, error?: unknown): void {
    if (!this.#running) return;
    this.#feedState(true);
    (this.options.log ?? defaultLog)(`${why}; opening it again in ${this.#retryMs} ms`, error);
    this.#retry = setTimeout(() => {
      this.#retry = null;
      void this.#connect();
    }, this.#retryMs);
    this.#retryMs = Math.min(this.#retryMs * 2, FEED_RETRY_MAX_MS);
  }

  #frame(text: string): void {
    let frame: unknown;
    try {
      frame = JSON.parse(text);
    } catch {
      return; // `pong`
    }
    if (!isStoreFeedFrame(frame)) return;
    if (!this.#held.has(frame.machine)) void this.refresh();
    else if (frame.t === 'store') void this.readMachine(frame.machine);
    else void this.readFate(frame.machine, frame.key);
  }

  // ---- Telling ----------------------------------------------------------------------------------------------------

  #failed(what: string, error: unknown): void {
    // A lost session, and Access's own sign-in, were told to the client's listeners already.
    if ((error instanceof StoreRefused && error.status === 401) || error instanceof AccessEnded) return;
    (this.options.log ?? defaultLog)(what, error);
  }

  #feedState(down: boolean): void {
    if (this.#down === down) return;
    this.#down = down;
    for (const listener of [...this.#listeners]) listener();
  }

  #publish(): void {
    this.#records.clear();
    this.#snapshot = this.#order.flatMap((ref) => {
      const held = this.#held.get(ref);
      if (held === undefined) return [];
      const { machine, index } = held;
      return [{ ...machine, heard: index?.heard ?? null, silent: index?.silent ?? false, kinds: index?.kinds ?? [], presses: index?.presses ?? [] }];
    });
    for (const listener of [...this.#listeners]) listener();
  }
}

/** `records` without those outside `stream`'s range as the index gives it (a record read after the index was, above its
 * `to`, comes back at the next read). */
function pruned(records: Map<number, StoreRead>, stream: StoreIndexStream): Map<number, StoreRead> {
  for (const seq of [...records.keys()]) if (seq < stream.from || seq > stream.to) records.delete(seq);
  return records;
}

/** Whether the records held of `stream`, pruned to its range, are exactly the ones the index shows. */
function current(records: Map<number, StoreRead>, stream: StoreIndexStream): boolean {
  return shownStreamDigest([...records].map(([seq, read]) => ({ seq, digest: read.digest }))) === stream.digest;
}

const defaultLog = (line: string, error?: unknown) => console.warn(`fleet: ${line}`, error ?? '');
