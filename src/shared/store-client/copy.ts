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
// and every two minutes whatever the feed says. A read that failed is made again without either (docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, section 2): for that machine alone, after `READ_RETRY_MS`, doubling to
// `READ_RETRY_MAX_MS`, until a read of it succeeds, it leaves the org, or the session ends.
// A machine's index is read again as soon as the kinds the last one named are in, each kind read beside the others: what
// became of a week's presses, or a kind whose read fails, holds back no other kind's change.
//
// A press's fate is the summary's while it is open (`waiting`, `handed`); once answered it is read by its key, and read
// again whenever the summary's `parts` rises past what was read (H1 as it landed, 3 to 5).
//
// A press's lines, which the components draw a press from (M7a; H7's Z7, S4 and S7): those of each press this page sent,
// kept by its key, and those of an open press another page made, read once by its key with the lines asked for (MAWS
// issue 1087, `storePressLinesPath`), since the hub erases them once the press is answered. They are kept for the session's
// life and go with the rest at `stop`, so a lost session or another identity keeps nothing of the store.
//
// Some records of a whole kind may be read only when they are asked for (`deferred`, `ask`): until then the copy knows
// them as the index names them, and they are not among its `records`. One asked for is kept current from then on.
import {
  isStoreFeedFrame,
  shownStreamDigest,
  STORE_RECORDS_MAX,
  storeFilePath,
  type Hex64,
  type PressFate,
  type PressLine,
  type StoreIndex,
  type StoreIndexKind,
  type StoreIndexStream,
  type StorePressSummary,
  type StorePressView,
  type StoreRead,
} from 'org-protocol';
import type { PressStanding } from '@shared/store-host/host';
import { AccessEnded, StoreRefused, type FeedSocket, type StoreClient } from './client';

/** `indexed`: the machine's index has been read, so `kinds` and `presses` are its, not yet-unknown. */
export type MachineCopy = { ref: string; name: string; store: boolean; indexed: boolean; heard: string | null; silent: boolean; kinds: StoreIndexKind[]; presses: StorePressSummary[] };

export interface StoreCopy {
  machines(): MachineCopy[];
  /** Whether the machines have been read since the copy started: an empty or a missing machine means none, not yet. */
  rostered(): boolean;
  /** Whole kinds; a stream kind's records come stream by stream, in rising number (by stream is FV4's to add). */
  records(machine: string, kind: string): StoreRead[];
  /** Whether every record a machine's index named of `kind`, those deferred aside, has been read, once; a later change being read leaves it so. */
  read(machine: string, kind: string): boolean;
  /** Reads records of `kind` that are deferred (`CopyOptions.deferred`), and keeps them current from now on. */
  ask(machine: string, kind: string, ids: readonly string[]): void;
  fate(machine: string, key: string): PressFate | null;
  /** Every press of the member's the copy shows for a kind of a machine, and every one this page sent from the moment
   * its sending settled, whether or not the index has caught up (Z7, a part's `presses`); one that names no record (a
   * channel's act, Fleet View FV4's G1) among them. */
  presses(machine: string, kind: string): CopiedPress[];
  bytesUrl(machine: string, kind: string, record: string, sha256: Hex64): string;
  subscribe(changed: () => void): () => void;
}

/** One press as a part's `presses` holds it (Z7's `StorePress`), its lines as signed: a host reads them back into its
 * unit's line. `record` is null for a press that names none; `recorded` is null while its arrival is not known; `lines`
 * null where the page holds none (S7). `mine`, `tried` and `over` (H8) are the app's main's to say, of its own kept acts. */
export type CopiedPress = { key: string; record: string | null; recorded: string | null; lines: PressLine[] | null; standing: PressStanding; mine?: true; tried?: true; over?: true };

/** A press this page sent, as its sending settled: taken at the hub, or of unknown arrival. */
export type SentPress = { key: string; kind: string; record: string | null; lines: PressLine[]; arrival: 'recorded' | 'unknown' };

/** How often everything is read again, whatever the feed says. */
export const RE_READ_MS = 120_000;
/** The first wait before the feed is opened again after it dropped; it doubles to `FEED_RETRY_MAX_MS`. */
export const FEED_RETRY_MS = 2_000;
const FEED_RETRY_MAX_MS = 60_000;
/** The first wait before a failed read is made again; it doubles to `READ_RETRY_MAX_MS`. */
export const READ_RETRY_MS = 2_000;
export const READ_RETRY_MAX_MS = 60_000;
/** The longest a press's answer waits to be told once it is read, so that those read one after another are told together. */
const TOLD_WITHIN_MS = 250;
/** The presses of one machine read side by side. */
const PRESSES_AT_ONCE = 8;
/** How long an answer to `ask` is waited for before what it asked for is read again with the rest. */
const ASK_WAIT_MS = 30_000;
/** The feed's close when what admitted it ended (H1's M2). */
export const FEED_ENDED = 4403;

type Held = {
  machine: { ref: string; name: string; store: boolean };
  index: StoreIndex | null;
  /** The kinds read to their end at least once since their machine was held (`read`). */
  read: Set<string>;
  /** The kinds whose open presses are still to be read, or tried, for the first time since then (`pressed`); null until
   * the index is read. */
  unpressed: Set<string> | null;
  /** By kind, by record id. */
  whole: Map<string, Map<string, StoreRead>>;
  /** By kind, the deferred records asked for. */
  asked: Map<string, Set<string>>;
  /** By kind, those of them being read now, with the digest they were asked for at. */
  asking: Map<string, Map<string, { digest: string | undefined }>>;
  /** By kind, by stream (`project\nwriter`), by number. */
  streams: Map<string, Map<string, Map<number, StoreRead>>>;
  /** Presses' fates as read or answered, with the `parts` they hold, when they were noted (`#tick`), and the view's kind,
   * record and time. */
  fates: Map<string, Noted>;
  /** The presses to read, which the newest index says, and those being read now, as an index named them. */
  pressing: Pressing;
};
type Pressing = { left: StorePressSummary[]; taken: Set<StorePressSummary>; readers: Set<Promise<void>>; failed: boolean };

const unread = (): Omit<Held, 'machine'> => ({ index: null, read: new Set(), unpressed: null, whole: new Map(), asked: new Map(), asking: new Map(), streams: new Map(), fates: new Map(), pressing: { left: [], taken: new Set(), readers: new Set(), failed: false } });

/** Stands for the machines' own list among what failed to be read. */
const ROSTER = Symbol('machines');

type Noted = { fate: PressFate; parts: number; tick: number; kind: string; record: string | null; recorded: string };

export type CopyOptions = {
  /** The feed closed `4403`: what admitted it ended, which the page reads as a session that ended. */
  ended?: () => void;
  /** Told at each feed frame and at each whole re-read, as it begins: when the page reads the member's count again (FV4's
   * G4), since a change of a kind's waits alone sends no frame. */
  heard?: () => void;
  /** The machines this surface reads: one this answers false for is never asked for, whatever names it (the app leaves its
   * own Mac out). Every machine where not given. */
  reads?: (machine: string) => boolean;
  /** The kinds this surface reads, its records and presses alone fetched. Every kind where not given. */
  kinds?: readonly string[];
  /** The records of a whole kind this surface reads only once it asks for them (`ask`), told by their ids. None where not given. */
  deferred?: (kind: string, id: string) => boolean;
  /** The presses read before a machine's others, since what the surface opens on is drawn by them. None where not given. */
  first?: (press: StorePressSummary) => boolean;
  /** Whether a failed read says the session is lost, so whoever holds the copy ends it and nothing is read again. By
   * default a `401`, and Access's own sign-in. */
  lost?: (error: unknown) => boolean;
  reReadMs?: number;
  feedRetryMs?: number;
  log?: (line: string, error?: unknown) => void;
};

const streamName = (s: { project: string; writer: string }) => `${s.project}\n${s.writer}`;
/** A press is named by its key at one machine: the hub holds a key unique per machine. */
const pressId = (machine: string, key: string) => `${machine}\n${key}`;
/** A fate only moves forward, so of two the later is the one further on. */
const RANK = { waiting: 0, handed: 1, answered: 2 } as const;
const partsOf = (fate: PressFate) => (fate.state !== 'answered' ? 0 : 'verdicts' in fate ? 1 + Object.keys(fate.verdicts).length : 1);

export class LiveCopy implements StoreCopy {
  #held = new Map<string, Held>();
  #order: string[] = [];
  #listeners = new Set<() => void>();
  #snapshot: MachineCopy[] = [];
  #records = new Map<string, StoreRead[]>();
  #presses = new Map<string, CopiedPress[]>();
  /** Lines by machine and press key (`pressId`): of each press this page sent, and of each open press read with its lines. */
  #lines = new Map<string, PressLine[]>();
  /** Presses read once for their lines, whatever came back: a hub of before MAWS issue 1087 gives none. */
  #linesAsked = new Set<string>();
  /** Presses this page sent, by machine and key, with their machine. */
  #sent = new Map<string, SentPress & { machine: string }>();
  /** Raised at every opening of the feed, so an older one that opens after a newer began is closed. */
  #opening = 0;
  /** Raised at every stop: a read that began before it writes nothing after it. */
  #generation = 0;
  #running = false;
  #socket: FeedSocket | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  /** Runs while something read is still to be told. */
  #telling: ReturnType<typeof setTimeout> | null = null;
  #retryMs: number;
  /** One read a machine at a time; a request made meanwhile runs once more after it. */
  #reading = new Map<string, { again: boolean; done: Promise<void> }>();
  /** What is to be read again after a failure, by machine, or `ROSTER` for the machines themselves: the wait last taken,
   * its timer while it runs, and when it failed last (`#failedAt`): a read that began before then does not settle it. */
  #failures = new Map<string | typeof ROSTER, { ms: number; timer: ReturnType<typeof setTimeout> | null; at: number }>();
  #failedAt = 0;
  /** Counts each fate noted, so an index read before a fate was noted does not drop it. */
  #tick = 0;
  /** The feed dropped, or did not open, and waits to be opened again: the page says it is not connected. */
  #down = false;
  /** The machines were read since the copy started. */
  #rostered = false;

  constructor(
    private readonly client: StoreClient,
    private readonly options: CopyOptions = {},
  ) {
    this.#retryMs = options.feedRetryMs ?? FEED_RETRY_MS;
  }

  // ---- What a view reads -------------------------------------------------------------------------------------------

  machines = (): MachineCopy[] => this.#snapshot;

  rostered = (): boolean => this.#rostered;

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

  read = (machine: string, kind: string): boolean => this.#held.get(machine)?.read.has(kind) ?? false;

  /** Whether a kind's presses still open on a machine have been read, or tried, once: before that, what they ask is not known here. */
  pressed = (machine: string, kind: string): boolean => this.#held.get(machine)?.unpressed?.has(kind) === false;

  ask = (machine: string, kind: string, ids: readonly string[]): void => {
    const held = this.#held.get(machine);
    if (held === undefined) return;
    const asked = held.asked.get(kind) ?? new Set<string>();
    held.asked.set(kind, asked);
    const lacks = ids.filter((id) => !asked.has(id));
    if (lacks.length === 0) return;
    const asking = held.asking.get(kind) ?? new Map<string, { digest: string | undefined }>();
    held.asking.set(kind, asking);
    const listed = held.index?.kinds.find((entry) => entry.kind === kind);
    const digests = new Map(listed?.form === 'whole' ? listed.records.map((record) => [record.id, record.digest]) : []);
    const mine = new Map(lacks.map((id) => [id, { digest: digests.get(id) }]));
    for (const [id, claim] of mine) {
      asked.add(id);
      asking.set(id, claim);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = () => {
      clearTimeout(timer);
      for (const [id, claim] of mine) if (asking.get(id) === claim) asking.delete(id);
    };
    const generation = this.#generation;
    const live = () => generation === this.#generation && this.#held.get(machine) === held;
    const failed = (error: unknown) => {
      over();
      if (live() && this.#failed(`reading ${machine}'s records`, error)) this.#readLater(machine);
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => failed(new Error('the hub did not answer')), ASK_WAIT_MS);
    };
    wait();
    // Beside whatever is being read of the machine, so nothing drawn waits for its presses
    const landed = () => {
      wait();
      this.#publish();
    };
    void this.#readRecords(machine, kind, lacks, live, landed).then(over, failed);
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

  presses = (machine: string, kind: string): CopiedPress[] => {
    const name = `${machine}\n${kind}`;
    const cached = this.#presses.get(name);
    if (cached !== undefined) return cached;
    const held = this.#held.get(machine);
    const keys = new Set<string>();
    for (const summary of held?.index?.presses ?? []) if (summary.kind === kind) keys.add(summary.key);
    for (const [key, noted] of held?.fates ?? []) if (noted.kind === kind) keys.add(key);
    for (const sent of this.#sent.values()) if (sent.machine === machine && sent.kind === kind) keys.add(sent.key);
    const presses: CopiedPress[] = [];
    for (const key of keys) {
      const summary = held?.index?.presses.find((p) => p.key === key);
      const noted = held?.fates.get(key);
      const sent = this.#sent.get(pressId(machine, key));
      const record = summary?.record ?? noted?.record ?? sent?.record ?? null;
      const fate = this.fate(machine, key);
      const lines = this.#lines.get(pressId(machine, key)) ?? null;
      if (fate !== null) presses.push({ key, record, recorded: summary?.recorded ?? noted?.recorded ?? null, lines, standing: fate.state === 'answered' ? fate : { state: fate.state } });
      // Sent with no answer and not found by its key: never drawn as not sent.
      else if (sent?.arrival === 'unknown') presses.push({ key, record, recorded: null, lines, standing: { state: 'unknown' } });
    }
    this.#presses.set(name, presses);
    return presses;
  };

  /** Whether the copy runs: between `start` and `stop`, the life of the session it was made for. */
  live = (): boolean => this.#running;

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
    for (const read of [...this.#failures.keys()]) this.#settled(read);
    const feed = this.#socket;
    this.#socket = null;
    feed?.close();
    this.#held.clear();
    this.#lines.clear();
    this.#linesAsked.clear();
    this.#sent.clear();
    this.#order = [];
    this.#reading.clear();
    this.#down = false;
    this.#rostered = false;
    this.#publish();
  }

  /** This Mac slept, and what was open is from before: the feed is opened again at once, and everything read, now and
   * when it opens, since it may not. */
  woke(): void {
    if (!this.#running) return;
    const feed = this.#socket;
    this.#socket = null;
    feed?.close();
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    this.#retryMs = this.options.feedRetryMs ?? FEED_RETRY_MS;
    void this.#connect();
    void this.refresh();
  }

  /** Reads the machines, then each machine's index and what it names. A read that fails leaves the copy as it was, and
   * is made again. */
  async refresh(): Promise<void> {
    this.options.heard?.();
    const generation = this.#generation;
    const began = this.#failedAt;
    let answer;
    try {
      answer = await this.client.machines();
    } catch (error) {
      if (generation === this.#generation && this.#failed('reading the machines', error)) this.#readLater(ROSTER);
      return;
    }
    if (generation !== this.#generation) return;
    this.#settled(ROSTER, began);
    const machines = answer.machines.filter((m) => this.#reads(m.ref));
    const named = new Set(machines.map((m) => m.ref));
    for (const ref of [...this.#held.keys()]) if (!named.has(ref)) this.#held.delete(ref);
    for (const ref of [...this.#failures.keys()]) if (ref !== ROSTER && !named.has(ref)) this.#settled(ref);
    for (const machine of machines) {
      const held = this.#held.get(machine.ref);
      if (held) held.machine = machine;
      else this.#held.set(machine.ref, { machine, ...unread() });
    }
    this.#order = machines.map((m) => m.ref);
    this.#rostered = true;
    this.#publish();
    // A machine the hub has never answered a store call holds no copy to read.
    await Promise.all(machines.filter((m) => m.store).map((m) => this.readMachine(m.ref)));
  }

  /** Reads one machine's index and reconciles its records and its presses against it; made again later if it failed. The
   * machine can be read again once its records are in, though its presses are not. */
  readMachine(ref: string): Promise<void> {
    const running = this.#reading.get(ref);
    if (running) {
      running.again = true;
      return running.done;
    }
    const entry = { again: false, done: Promise.resolve() };
    entry.done = (async () => {
      try {
        let read: { failed: boolean; presses: Promise<boolean> };
        let began: number;
        do {
          entry.again = false;
          began = this.#failedAt;
          read = await this.#readMachine(ref);
          if (this.#reading.get(ref) !== entry) return; // stopped meanwhile, and perhaps started again
        } while (entry.again);
        this.#reading.delete(ref);
        const generation = this.#generation;
        if (read.failed) this.#readLater(ref);
        const unsettled = await read.presses;
        if (generation !== this.#generation) return;
        if (unsettled) this.#readLater(ref);
        else if (!read.failed) this.#settled(ref, began);
      } finally {
        if (this.#reading.get(ref) === entry) this.#reading.delete(ref);
      }
    })();
    this.#reading.set(ref, entry);
    return entry.done;
  }

  /** Reads one press's fate by its key, with its lines where another page made it and this one holds none yet; one that
   * failed is made good by its machine's index, which says how far the press is. */
  async readFate(ref: string, key: string): Promise<void> {
    const generation = this.#generation;
    const id = pressId(ref, key);
    const lacks = !this.#lines.has(id) && !this.#linesAsked.has(id);
    try {
      const view = await (lacks ? this.client.pressLines(ref, key) : this.client.fate(ref, key));
      if (generation !== this.#generation) return;
      if (lacks) this.#linesAsked.add(id);
      this.noteFate(ref, view);
    } catch (error) {
      if (generation === this.#generation && this.#failed(`reading the fate of ${key}`, error)) this.#readLater(ref);
    }
  }

  /** A fate the page was answered (a press it sent, a cancel, a fate read by its key). */
  noteFate(ref: string, view: StorePressView): void {
    if (!this.#running) return;
    let held = this.#held.get(ref);
    if (held === undefined) {
      // Pressed before the copy read its machines: held until they are read, which keeps or drops it.
      held = { machine: { ref, name: ref, store: true }, ...unread() };
      this.#held.set(ref, held);
    }
    this.#note(held, view);
    this.#publish();
  }

  /** A press this page sent, as its sending settled (`pressing`'s `press`): its lines kept by its key, and one of unknown
   * arrival shown as such until the copy shows it arrived. */
  noteSent(ref: string, sent: SentPress): void {
    if (!this.#running) return;
    const id = pressId(ref, sent.key);
    this.#lines.set(id, sent.lines);
    // The copy may have shown it arrived already (its fate noted as it was sent again): that stands.
    const held = this.#held.get(ref);
    const arrival = held?.fates.has(sent.key) || held?.index?.presses.some((p) => p.key === sent.key) ? 'recorded' : sent.arrival;
    this.#sent.set(id, { ...sent, arrival, machine: ref });
    this.#publish();
  }

  /** A press's view as read or answered: its fate, unless one further on is held already (a read that left before a
   * cancel or an answer was noted comes back behind it); its lines where it carries them; and, for a press this page
   * sent, that it arrived. */
  #note(held: Held, view: StorePressView): void {
    const key = view.fate.key;
    const before = held.fates.get(key);
    const parts = partsOf(view.fate);
    const behind = before !== undefined && (RANK[before.fate.state] > RANK[view.fate.state] || (RANK[before.fate.state] === RANK[view.fate.state] && before.parts > parts));
    const fate = behind ? { fate: before.fate, parts: before.parts } : { fate: view.fate, parts };
    held.fates.set(key, { ...fate, tick: ++this.#tick, kind: view.kind, record: view.record, recorded: view.recorded });
    const id = pressId(held.machine.ref, key);
    if (view.lines !== undefined) this.#lines.set(id, view.lines);
    this.#arrived(id);
  }

  /** A press this page sent is known to have arrived: once the hub forgets it, it is never drawn as unknown again. */
  #arrived(id: string): void {
    const sent = this.#sent.get(id);
    if (sent?.arrival === 'unknown') this.#sent.set(id, { ...sent, arrival: 'recorded' });
  }

  // ---- Reading -----------------------------------------------------------------------------------------------------

  /** Answers once its records are in whether anything of them failed and is to be read again, and with `presses`, once
   * those are, whether anything of them is. */
  async #readMachine(ref: string): Promise<{ failed: boolean; presses: Promise<boolean> }> {
    const none = Promise.resolve(false);
    const generation = this.#generation;
    const own = this.#held.get(ref);
    const live = () => generation === this.#generation && own !== undefined && this.#held.get(ref) === own;
    const since = this.#tick;
    let index: StoreIndex;
    try {
      index = this.#ofKinds(await this.client.index(ref));
    } catch (error) {
      // A machine that left the org is no longer the member's to read: nothing of it is kept.
      if (error instanceof StoreRefused && error.error === 'not-found' && live()) {
        this.#held.set(ref, { machine: own!.machine, ...unread() }); // another, so nothing still being read lands in it
        this.#publish();
        return { failed: false, presses: none };
      }
      return { failed: this.#failed(`reading ${ref}'s index`, error), presses: none };
    }
    if (!live()) return { failed: false, presses: none };
    const held = this.#held.get(ref)!;
    held.index = index;
    const kinds = new Set(index.kinds.map((k) => k.kind));
    for (const kind of [...held.read]) if (!kinds.has(kind)) held.read.delete(kind);
    for (const kind of [...held.whole.keys()]) if (!kinds.has(kind) || index.kinds.find((k) => k.kind === kind)!.form !== 'whole') held.whole.delete(kind);
    for (const kind of [...held.streams.keys()]) if (!kinds.has(kind) || index.kinds.find((k) => k.kind === kind)!.form !== 'streams') held.streams.delete(kind);
    this.#publish();
    // Side by side: what became of a press does not wait for the records, nor a record for a month's presses.
    const presses = this.#readFates(ref, index.presses, since, live);
    return { failed: await this.#readKinds(ref, index.kinds, live), presses };
  }

  /** Reads what the index names of each kind. Answers whether any of it is to be read again. */
  async #readKinds(ref: string, kinds: readonly StoreIndexKind[], live: () => boolean): Promise<boolean> {
    const held = this.#held.get(ref)!;
    const failed = await Promise.all(
      kinds.map(async (kind) => {
        try {
          if (kind.form === 'whole') await this.#readWhole(ref, kind, live);
          else await this.#readStreams(ref, kind, live);
          if (!live()) return false;
          held.read.add(kind.kind);
          this.#publish();
          return false;
        } catch (error) {
          return live() && this.#failed(`reading ${ref}'s ${kind.kind} records`, error);
        }
      }),
    );
    return failed.includes(true);
  }

  async #readWhole(ref: string, kind: Extract<StoreIndexKind, { form: 'whole' }>, live: () => boolean): Promise<void> {
    const held = this.#held.get(ref)!;
    const records = held.whole.get(kind.kind) ?? new Map<string, StoreRead>();
    held.whole.set(kind.kind, records);
    const named = new Map(kind.records.map((r) => [r.id, r.digest]));
    for (const id of [...records.keys()]) if (!named.has(id)) records.delete(id);
    const asked = held.asked.get(kind.kind);
    for (const id of asked ?? []) if (!named.has(id)) asked!.delete(id);
    const asking = held.asking.get(kind.kind); // on their way at this digest, and not to be waited for before the other kinds
    const wanted = (id: string) => this.options.deferred?.(kind.kind, id) !== true || asked?.has(id) === true;
    await this.#readRecords(ref, kind.kind, [...named].filter(([id, digest]) => wanted(id) && records.get(id)?.digest !== digest && asking?.get(id)?.digest !== digest).map(([id]) => id), live);
  }

  /** Reads these records of a whole kind into the copy; `landed` is told after each answer. */
  async #readRecords(ref: string, kind: string, ids: readonly string[], live: () => boolean, landed?: () => void): Promise<void> {
    const held = this.#held.get(ref)!;
    // The digest the latest index gives a record; undefined for one it does not name
    const digestOf = (id: string) => {
      const entry = held.index?.kinds.find((k) => k.kind === kind);
      return entry?.form === 'whole' ? entry.records.find((r) => r.id === id)?.digest : undefined;
    };
    let lacking = [...ids];
    while (lacking.length > 0) {
      const asked = lacking.slice(0, STORE_RECORDS_MAX);
      const answer = await this.client.records(ref, kind, asked);
      if (!live()) return;
      const records = held.whole.get(kind) ?? new Map<string, StoreRead>();
      held.whole.set(kind, records);
      for (const read of answer.records) {
        const { id } = read.envelope;
        // Two reads can be out at once: one that left earlier never takes the place of what the index names now
        const digest = digestOf(id);
        if (digest !== undefined && (read.digest === digest || records.get(id)?.digest !== digest)) records.set(id, read);
      }
      // An id in neither list is one the member may no longer read: it is gone.
      const answered = new Set([...answer.records.map((r) => r.envelope.id), ...answer.rest]);
      for (const id of asked) if (!answered.has(id)) records.delete(id);
      landed?.();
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

  /** Drops the fates of presses the index no longer names (but one noted since it was asked for), reads each open press
   * whose lines the page holds none of once with its lines, and each answered press whose `parts` rose past what was
   * read. Those the surface wants first (`CopyOptions.first`), then the open ones, then the latest answered: there can be a
   * month's. Each is told soon after it is had, and none waits for another. Answers whether anything of a press is to be read again. */
  async #readFates(ref: string, presses: StorePressSummary[], since: number, live: () => boolean): Promise<boolean> {
    const held = this.#held.get(ref)!;
    const keys = new Set(presses.map((p) => p.key));
    for (const [key, read] of [...held.fates]) if (!keys.has(key) && read.tick <= since) held.fates.delete(key);
    for (const { key } of presses) this.#arrived(pressId(ref, key));
    const { pressing } = held;
    const lacks = ({ key, parts }: StorePressSummary) => (held.fates.get(key)?.parts ?? -1) < parts;
    const open = presses.filter((p) => p.state !== 'answered' && !this.#lines.has(pressId(ref, p.key)) && !this.#linesAsked.has(pressId(ref, p.key)));
    const answered = presses.filter((p) => p.state === 'answered' && lacks(p)).reverse();
    const { first = () => false } = this.options;
    const taken = ({ key, state, parts }: StorePressSummary) => [...pressing.taken].some((one) => one.key === key && one.state === state && one.parts >= parts);
    const lacking = [...open, ...answered].filter((press) => !taken(press));
    pressing.left = [...lacking.filter(first), ...lacking.filter((press) => !first(press))];
    const began = held.unpressed === null;
    held.unpressed ??= new Set(open.map(({ kind }) => kind));
    // A kind's open presses are read, or tried, once none is left or being read
    const openRead = () => {
      const still = new Set([...pressing.left, ...pressing.taken].flatMap(({ kind, state }) => (state === 'answered' ? [] : [kind])));
      const done = [...held.unpressed!].filter((kind) => !still.has(kind));
      for (const kind of done) held.unpressed!.delete(kind);
      return done.length > 0;
    };
    if (openRead() || began) this.#publish();
    const readEach = async () => {
      for (let press = pressing.left.shift(); press !== undefined; press = pressing.left.shift()) {
        const { key } = press;
        const isOpen = press.state !== 'answered';
        if (!isOpen && !lacks(press)) continue; // the feed told of it meanwhile
        pressing.taken.add(press);
        try {
          const view = await (isOpen ? this.client.pressLines(ref, key) : this.client.fate(ref, key));
          if (!live()) return;
          if (isOpen) this.#linesAsked.add(pressId(ref, key));
          this.#note(held, view);
          this.#publishSoon();
        } catch (error) {
          // Asked again at the next read; the other presses are read meanwhile.
          if (this.#failed(`reading ${isOpen ? 'the lines' : 'the fate'} of ${key}`, error)) pressing.failed = true;
          if (!live()) return;
        } finally {
          pressing.taken.delete(press);
        }
        if (isOpen && openRead()) this.#publish();
      }
    };
    // Those already reading take from what this index left
    if (pressing.readers.size === 0) pressing.failed = false;
    for (let n = Math.min(PRESSES_AT_ONCE - pressing.readers.size, pressing.left.length); n > 0; n--) {
      const reader = readEach().finally(() => pressing.readers.delete(reader));
      pressing.readers.add(reader);
    }
    while (pressing.readers.size > 0) await Promise.all(pressing.readers);
    if (!live()) return false;
    this.#publish();
    return pressing.failed;
  }

  /** Reads again what failed (a machine, or the machines), once its wait has passed: twice the last one's, from
   * `READ_RETRY_MS` to `READ_RETRY_MAX_MS`. A wait already running stands; a machine no longer held is not read. */
  #readLater(what: string | typeof ROSTER): void {
    if (!this.#running || (what !== ROSTER && !this.#held.has(what))) return;
    const at = ++this.#failedAt;
    const before = this.#failures.get(what);
    if (before !== undefined && before.timer !== null) return void (before.at = at);
    const ms = before === undefined ? READ_RETRY_MS : Math.min(before.ms * 2, READ_RETRY_MAX_MS);
    const timer = setTimeout(() => {
      const failure = this.#failures.get(what);
      if (failure !== undefined) failure.timer = null;
      void (what === ROSTER ? this.refresh() : this.readMachine(what));
    }, ms);
    this.#failures.set(what, { ms, timer, at });
  }

  /** A read of it that began at `began` succeeded, or it is no longer to be read (none given): no failure of it from
   * before then is left. */
  #settled(what: string | typeof ROSTER, began = Infinity): void {
    const failure = this.#failures.get(what);
    if (failure === undefined || failure.at > began) return;
    if (failure.timer !== null) clearTimeout(failure.timer);
    this.#failures.delete(what);
  }

  // ---- The feed ----------------------------------------------------------------------------------------------------

  async #connect(): Promise<void> {
    const generation = this.#generation;
    const opening = ++this.#opening;
    let feed: FeedSocket;
    try {
      feed = await this.client.feed();
    } catch (error) {
      if (generation === this.#generation && opening === this.#opening) this.#reconnect('opening the feed', error);
      return;
    }
    if (generation !== this.#generation || opening !== this.#opening || !this.#running) return feed.close();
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
    if (!isStoreFeedFrame(frame) || !this.#reads(frame.machine)) return;
    if (frame.t === 'store' && this.options.kinds !== undefined && !frame.kinds.some((kind) => this.options.kinds!.includes(kind))) return;
    // A refresh tells it as it begins
    if (this.#held.has(frame.machine)) this.options.heard?.();
    if (!this.#held.has(frame.machine)) void this.refresh();
    else if (frame.t === 'store') void this.readMachine(frame.machine);
    else void this.readFate(frame.machine, frame.key);
  }

  // ---- Telling ----------------------------------------------------------------------------------------------------

  /** Logs a failed read; answers whether it is to be made again. */
  #failed(what: string, error: unknown): boolean {
    // A lost session, and Access's own sign-in, were told to the client's listeners already, who end the copy.
    if ((this.options.lost ?? isLost)(error)) return false;
    (this.options.log ?? defaultLog)(what, error);
    return true;
  }

  #reads(machine: string): boolean {
    return this.options.reads?.(machine) ?? true;
  }

  /** An index less the kinds this surface does not read, and the presses on them. */
  #ofKinds(index: StoreIndex): StoreIndex {
    const { kinds } = this.options;
    if (kinds === undefined) return index;
    return { ...index, kinds: index.kinds.filter((k) => kinds.includes(k.kind)), presses: index.presses.filter((p) => kinds.includes(p.kind)) };
  }

  #feedState(down: boolean): void {
    if (this.#down === down) return;
    this.#down = down;
    for (const listener of [...this.#listeners]) listener();
  }

  #publishSoon(): void {
    this.#telling ??= setTimeout(() => this.#publish(), TOLD_WITHIN_MS);
  }

  #publish(): void {
    if (this.#telling !== null) clearTimeout(this.#telling);
    this.#telling = null;
    this.#records.clear();
    this.#presses.clear();
    this.#snapshot = this.#order.flatMap((ref) => {
      const held = this.#held.get(ref);
      if (held === undefined) return [];
      const { machine, index } = held;
      return [{ ...machine, indexed: index !== null, heard: index?.heard ?? null, silent: index?.silent ?? false, kinds: index?.kinds ?? [], presses: index?.presses ?? [] }];
    });
    for (const listener of [...this.#listeners]) listener();
  }
}

const isLost = (error: unknown): boolean => (error instanceof StoreRefused && error.status === 401) || error instanceof AccessEnded;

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
