// Fleet View's reader (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F4 to F8 and M2; Interfaces,
// "The pace"): the one owner of the rows last read, the pace and `fleet-kept.json`, which both of the store's Fleet View
// kinds (`session` and `channel`, kinds.ts) ask for their records, and which fills the channel's standing's
// `ThreadSource` (M3).
//
// **Linked** is its own word, built from `rl10.members`' `onSeen` tellings alone: false from a link's end or a
// restatement's opening, true from that restatement's `done`. Until then the endpoint's records are what the link left
// behind and say nothing of which sessions are private, so no stamp is answered and no read is made. Nothing reads
// `sminosView().restating` for it: that flag drops before the restatement's withdrawals are done.
//
// **N** rises whenever what must sync at once is seen to differ from what it was at the telling before (the digests U
// and O of the pace, at each telling and each change of the org's head), whenever linked turns, and at `acted`. A read
// is made only from a listing whose command started after the last rise (F8): each ask of `fresh()` is tagged with N as
// it starts, one runs at a time, and a read whose rows' tag is not N in its synchronous step answers null.
//
// **The stamps** are made from the endpoint's records, the head and what is kept, with no spine, so a daemon started
// again computes the stamp it had and reads nothing. A state-only change is let through at most once in `churnMs` and
// trailed once after it; the rows a pace's own timer reads for are never the ones in hand (a state, a summary, a
// session's late row is what the read is for).
//
// **A read** awaits everything first (the link, the listing, each channel shown), then makes its records in one
// synchronous step from the rows and the endpoint's records as they are in that step, and writes what is kept after it.
// Nothing here logs content: a kind's name, a channel's id, a count and the listing service's word for a failure.
import { isStoreName, type StoreRecord } from 'org-protocol';
import { CHANNEL_KIND, ChannelBodySchema, cutChannel, SESSION_KIND, SessionBodySchema, type ChannelBody, type SessionBody } from '@shared/fleet/records';
import type { FleetDoorSet, FleetSource } from '@shared/fleet/source';
import { FLEET_TIMING, type FleetTiming } from '@shared/fleet/timing';
import { ChannelUnavailable, type ThreadSource } from '../channel-standing';
import { memberChannels, type Member, type SeenWhat } from '../rl10/members';
import type { SessionRecord } from '../sources';
import type { StoreOf } from '../state/store';
import type { KindRead } from '../store/kind';
import type { FleetPace } from './kept';
import { AGES, digest, EVERY_THREAD, MACHINE, recut, resolveOwners, rowDigest, select, steady, type Ages, type HeldSession, type Selection } from './select';

/** What the reader reads of the endpoint's records (`rl10.members`). */
export type FleetRecords = {
  sessions(): string[];
  get(session: string): Member | null;
  recordOf(session: string): SessionRecord | null;
  appSessionId(session: string): string | null;
  onSeen(listener: (what: SeenWhat) => void): () => void;
};

export type FleetReaderDeps = {
  source: FleetSource;
  records: FleetRecords;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** `fleet-kept.json`: the enrollment held now and what was kept under it (null: no enrollment held); written whole under `of`. */
  kept: { read(): { of: StoreOf; pace: FleetPace | null } | null; write(of: StoreOf, pace: FleetPace): void };
  now(): number;
  log(line: string): void;
  timing?: Partial<FleetTiming>;
};

type Kind = 'session' | 'channel';
type Rows = { tag: number; at: number; listing: number; readAt: string; rows: readonly unknown[] };
type RowsRead = { ok: true; rows: Rows } | { ok: false; why: string };
type Timer = ReturnType<typeof setTimeout>;

const ENDED: ReadonlySet<string> = new Set(['retired', 'gone']);

export class FleetReader implements ThreadSource {
  readonly #deps: FleetReaderDeps;
  readonly #timing: FleetTiming;
  #link: 'none' | 'restating' | 'linked' = 'none';
  readonly #linkWaiters = new Set<() => void>();
  #n = 0;
  /** U and O as last seen at a telling, and the machine's owners last read (null: not yet, and N not yet followed). */
  #seen: string | null = null;
  #machine: readonly string[] | null = null;
  /** Rises at every change of enrollment: a read that awaited across one answers null. */
  #epoch = 0;
  #rows: Rows | null = null;
  #ask: { tag: number; done: Promise<RowsRead> } | null = null;
  #listings = 0;
  #loaded = false;
  #of: StoreOf | null = null;
  #pace: FleetPace | null = null;
  readonly #watches: Record<Kind, Set<() => void>> = { session: new Set(), channel: new Set() };
  #settle: Timer | null = null;
  #churnTimer: Timer | null = null;
  #trailTimer: Timer | null = null;
  readonly #arrivals = new Map<string, Timer>();
  readonly #arrived = new Map<string, number>();
  #showTimer: Timer | null = null;
  #showTries = 0;
  readonly #logged = new Set<string>();
  #unseen: (() => void) | null = null;
  #stopped = false;

  constructor(deps: FleetReaderDeps) {
    this.#deps = deps;
    this.#timing = { ...FLEET_TIMING, ...deps.timing };
  }

  /** Listens to the endpoint's records (before sminos can connect: linked starts false). */
  start(): void {
    if (this.#unseen !== null || this.#stopped) return;
    this.#unseen = this.#deps.records.onSeen((what) => this.#told(what));
  }

  stop(): void {
    this.#stopped = true;
    this.#unseen?.();
    this.#unseen = null;
    this.#clearTimers();
    this.#wake();
  }

  /** A kind's watch: told of a possible change, from outside the spine. */
  watch(kind: Kind, changed: () => void): () => void {
    this.#watches[kind].add(changed);
    return () => this.#watches[kind].delete(changed);
  }

  /** The org's head or its certificates moved: the machine's owners are read again, and what they move is seen. */
  headMoved(): void {
    const read = this.#deps.machineOwners();
    void read.owners.then(
      (owners) => {
        if (this.#stopped || !read.stands()) return;
        this.#setMachine(owners);
        this.#settled();
      },
      () => {},
    );
  }

  /** The enrollment changed: everything held in memory dropped, the timers among it; an awaiting read answers null. */
  enrollmentChanged(): void {
    this.#epoch += 1;
    this.#n += 1;
    this.#rows = null;
    this.#ask = null;
    this.#loaded = false;
    this.#of = null;
    this.#pace = null;
    this.#arrived.clear();
    this.#showTries = 0;
    this.#clearTimers();
    this.#wake();
  }

  /**
   * The door applied an act, or wrote its request (M3): both kinds read again from a listing begun after it, and a channel
   * it names is shown again. A channel a create made has no copy, and is shown as one new to the set.
   */
  acted(channel?: string): void {
    const pace = this.#paceNow();
    pace.owed.session += 1;
    pace.owed.channel += 1;
    const copy = channel === undefined ? undefined : pace.channels[channel];
    if (copy !== undefined) copy.shownAt = 0;
    this.#n += 1;
    this.#save();
    this.#settled();
  }

  // ---- the stamps ---------------------------------------------------------------------------------------------------

  /** `session`'s stamp: U, the churn mark as last let through, and its counter; null while not linked. */
  async sessionStamp(): Promise<string | null> {
    if (this.#link !== 'linked') return null;
    const owners = this.#setMachine(await this.#deps.machineOwners().owners);
    if (this.#link !== 'linked' || this.#stopped) return null;
    const { u, c } = this.#digests(owners);
    const pace = this.#paceNow(c);
    const now = this.#deps.now();
    let moved = false;
    if (pace.churn.trail !== null && now >= pace.churn.trail) {
      // the trailing read is a read the gap counts from: it takes C as it is, and is trailed in turn only where C moved
      // since the mark it trails (so a C that came back to that mark is not let through again the moment it moves)
      pace.owed.session += 1;
      pace.churn = { value: c, at: now, trail: c !== pace.churn.value ? now + this.#timing.churnMs : null };
      moved = true;
    } else if (now - pace.churn.at >= this.#timing.churnMs && c !== pace.churn.value) {
      pace.churn = { value: c, at: now, trail: now + this.#timing.churnMs };
      moved = true;
    }
    if (moved) {
      this.#rows = null; // what this read is for (a state, a summary written after its turn) is not in the rows in hand
      this.#save();
    }
    this.#armChurn(c);
    return digest([SESSION_KIND, u, pace.churn.value, pace.owed.session]);
  }

  /** `channel`'s stamp: O and its counter; null while not linked. */
  async channelStamp(): Promise<string | null> {
    if (this.#link !== 'linked') return null;
    const { o, c } = this.#digests(this.#machine ?? []);
    const pace = this.#paceNow(c);
    return digest([CHANNEL_KIND, o, pace.owed.channel]);
  }

  // ---- the reads ----------------------------------------------------------------------------------------------------

  /** `session`'s whole read (F4, F3), or null: not linked, the listing not read, or something moved while it awaited. */
  async readSessions(): Promise<KindRead | null> {
    const epoch = this.#epoch;
    const prepared = await this.#prepare(epoch);
    if (prepared === null) return null;
    const { rows, stands } = prepared;
    // the synchronous step (F8)
    if (!this.#current(epoch, rows, stands)) return null;
    const sel = this.#select(rows);
    const pace = this.#paceNow();
    const now = this.#deps.now();
    const readAt = isoOf(rows.readAt, now);
    const records: StoreRecord[] = [];
    const sessions: FleetPace['sessions'] = {};
    for (const s of sel.sent) {
      const appSessionId = s.held.lane === 'B' ? (s.held.appSessionId ?? pace.sessions[s.row.session]?.appSessionId ?? null) : null;
      const last = pace.sessions[s.row.session];
      const rowSum = rowDigest(s.row, [s.held.lane, appSessionId]);
      const ages = steady(s.row, readAt, last === undefined ? undefined : agesOf(last), last?.digest === rowSum, this.#timing.steadyMs);
      const row = { ...s.row };
      for (const age of AGES) {
        if (ages[age] === undefined) delete row[age];
        else row[age] = ages[age];
      }
      const body: SessionBody = SessionBodySchema.parse({ v: 1, read_at: ages.read_at, lane: s.held.lane, appSessionId, row });
      const project = isStoreName(s.held.project, 64) ? s.held.project : null;
      records.push({ envelope: { v: 1, kind: SESSION_KIND, id: s.row.session, whose: { of: 'session', session: s.row.session, project, owners: s.owners }, lapses: null, bytes: [] }, body });
      sessions[s.row.session] = { digest: rowSum, ...ages, appSessionId };
    }
    pace.sessions = sessions;
    // the pace's table, "a session read ends"
    if (sel.basis !== pace.basis || Object.values(pace.channels).some((copy) => now - copy.shownAt > this.#timing.channelMs)) {
      pace.owed.channel += 1;
      this.#save();
      this.#tell('channel');
    } else this.#save();
    this.#arrivalsFor([...sel.unrowed, ...sel.drifted]);
    return { form: 'whole', status: { on: true, set: null, private: sel.private }, records };
  }

  /** `channel`'s whole read (F5, F8), or null as `readSessions`. A channel that cannot be shown does not fail it. */
  async readChannels(): Promise<KindRead | null> {
    const epoch = this.#epoch;
    const prepared = await this.#prepare(epoch);
    if (prepared === null) return null;
    const { rows, stands } = prepared;
    if (!this.#current(epoch, rows, stands)) return null;
    const before = this.#select(rows);
    const door: FleetDoorSet = await this.#deps.source.doorSet().catch((): FleetDoorSet => ({ is: 'unknown' }));
    // each channel new to the set, acted on, or older than `channelMs`, shown one at a time
    const fresh = new Map<string, ChannelBody | null>();
    for (const id of before.channels) {
      const copy = this.#paceNow().channels[id];
      if (copy !== undefined && copy.shownAt !== 0 && this.#deps.now() - copy.shownAt <= this.#timing.channelMs) continue;
      const shown = await this.#deps.source.channel(id).catch(() => ({ ok: false }) as const);
      if (epoch !== this.#epoch) return null;
      const cut = shown.ok ? cutChannel(shown.shown, EVERY_THREAD) : null;
      fresh.set(id, cut !== null && cut.id === id ? cut : null);
    }
    // the synchronous step (F8)
    if (!this.#current(epoch, rows, stands)) return null;
    const sel = this.#select(rows);
    const pace = this.#paceNow();
    const now = this.#deps.now();
    const records: StoreRecord[] = [];
    let missing = false;
    for (const id of sel.channels) {
      const shown = fresh.get(id);
      if (shown !== undefined && shown !== null) pace.channels[id] = { shownAt: now, shown };
      else if (shown === null && this.#once(`show:${id}`)) {
        this.#deps.log(`endpoint: the store's channel ${id} could not be shown; ${pace.channels[id] === undefined ? 'it is left out and read for again' : 'its kept copy stands'}`);
      }
      const copy = pace.channels[id];
      if (copy === undefined) {
        missing = true;
        continue;
      }
      const body = ChannelBodySchema.parse(recut(copy.shown, sel.openThreads));
      records.push({ envelope: { v: 1, kind: CHANNEL_KIND, id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body });
    }
    for (const id of Object.keys(pace.channels)) if (!sel.channels.includes(id)) delete pace.channels[id];
    pace.basis = sel.basis;
    this.#save();
    this.#retryShows(missing);
    return { form: 'whole', status: { on: true, set: door.is === 'set' ? door.set : null, private: [] }, records };
  }

  // ---- the threads' source (M3's standing) ---------------------------------------------------------------------------

  async ask(): Promise<void> {
    if (this.#link !== 'linked') throw new ChannelUnavailable('not-linked');
    const read = await this.#rowsNow(this.#epoch);
    if (!read.ok) throw new ChannelUnavailable(read.why);
  }

  mark(): string | null {
    return this.#link !== 'linked' ? null : `${this.#n}:${this.#rows?.listing ?? 'none'}`;
  }

  of(thread: string): { session: string } | null {
    const found = new Set<string>();
    for (const raw of this.#rows?.rows ?? []) {
      const r = raw as Record<string, unknown> | null;
      if (r === null || typeof r !== 'object' || r.local !== true || r.thread !== thread || typeof r.session !== 'string' || typeof r.state !== 'string' || ENDED.has(r.state)) continue;
      found.add(r.session);
    }
    return found.size === 1 ? { session: [...found][0]! } : null;
  }

  // ---- inside -------------------------------------------------------------------------------------------------------

  /** The link, the listing and the head's owners, awaited; null where a read is not to be made now. */
  async #prepare(epoch: number): Promise<{ rows: Rows; stands: () => boolean } | null> {
    if (!(await this.#linked())) return null;
    const read = await this.#rowsNow(epoch);
    if (!read.ok) {
      if (epoch === this.#epoch && this.#once(`listing:${read.why}`)) this.#deps.log(`endpoint: the store's fleet kinds could not read the listing (${read.why}); nothing is sent until it reads`);
      return null;
    }
    const owners = this.#deps.machineOwners();
    this.#setMachine(await owners.owners);
    return { rows: read.rows, stands: owners.stands };
  }

  /** In the synchronous step: the same enrollment, linked, the rows begun after the last change that must sync, the same head. */
  #current(epoch: number, rows: Rows, stands: () => boolean): boolean {
    return !this.#stopped && epoch === this.#epoch && this.#link === 'linked' && rows.tag === this.#n && stands();
  }

  #held(): Map<string, HeldSession> {
    const held = new Map<string, HeldSession>();
    const records = this.#deps.records;
    for (const session of records.sessions()) {
      const member = records.get(session);
      const record = records.recordOf(session);
      if (member === null || record === null) continue;
      held.set(session, {
        session,
        lane: record.lane,
        access: record.access,
        owners: record.owners,
        project: member.project,
        appSessionId: record.lane === 'B' ? records.appSessionId(session) : null,
        channels: memberChannels(member),
        state: member.state,
        alias: member.alias,
        title: member.title ?? null,
      });
    }
    return held;
  }

  #select(rows: Rows): Selection {
    return select(rows.rows, this.#held(), this.#machine ?? []);
  }

  /** U (what must sync at once), C (the churn's) and O (the open sessions' channels), from the records and `owners`. */
  #digests(owners: readonly string[]): { u: string; c: string; o: string } {
    this.#load(); // U resolves an unjoined lane B session's appSessionId from what is kept
    const held = [...this.#held().values()].sort((a, b) => (a.session < b.session ? -1 : 1));
    const kept = this.#pace?.sessions ?? {};
    const u = held.map((s) => [s.session, s.lane, s.access ?? null, resolveOwners(s.owners, owners), [...s.channels].sort(), s.lane === 'B' ? (s.appSessionId ?? kept[s.session]?.appSessionId ?? null) : null]);
    const c = held.map((s) => [s.session, s.state, s.alias, s.project, s.title]);
    const o = held.filter((s) => s.access !== 'private' && s.owners.includes(MACHINE)).map((s) => [s.session, [...s.channels].sort()]);
    return { u: digest([u, owners]), c: digest(c), o: digest(o) };
  }

  #told(what: SeenWhat): void {
    if (this.#stopped) return;
    const was = this.#link;
    if (what === 'ended') this.#link = 'none';
    else if (what === 'opened') this.#link = 'restating';
    else if (what === 'done') this.#link = 'linked';
    if ((was === 'linked') !== (this.#link === 'linked')) this.#n += 1;
    if (was !== this.#link) this.#wake();
    this.#observe();
    if (this.#link === 'linked') this.#armChurn(this.#digests(this.#machine ?? []).c);
    this.#settled();
  }

  /**
   * The machine's owners as read now, sorted. The first read starts N's following of U (whose owners it resolves) with
   * no rise; a later one that differs is a change of the head, which `#observe` sees.
   */
  #setMachine(owners: readonly string[]): readonly string[] {
    const sorted = [...owners].sort();
    if (this.#machine === null) this.#seen = null;
    this.#machine = sorted;
    this.#observe();
    return sorted;
  }

  /** N rises where U or O differs from what it was at the telling before (followed once the machine's owners are read). */
  #observe(): void {
    if (this.#machine === null) return;
    const { u, o } = this.#digests(this.#machine);
    const seen = digest([u, o]);
    if (this.#seen !== null && this.#seen !== seen) this.#n += 1;
    this.#seen = seen;
  }

  /** Both kinds' watches told once `settleMs` after the first change of a burst. */
  #settled(): void {
    if (this.#settle !== null || this.#stopped) return;
    this.#settle = setTimeout(() => {
      this.#settle = null;
      this.#tell('session');
      this.#tell('channel');
    }, this.#timing.settleMs);
    this.#settle.unref?.();
  }

  #tell(kind: Kind): void {
    for (const changed of [...this.#watches[kind]]) {
      try {
        changed();
      } catch {
        // a watch's caller is the engine, which only asks for a pass
      }
    }
  }

  /** Linked now; while a restatement is open, after waiting for it up to `linkWaitMs`. */
  async #linked(): Promise<boolean> {
    if (this.#link !== 'restating') return this.#link === 'linked';
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#linkWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, this.#timing.linkWaitMs);
      timer.unref?.();
      this.#linkWaiters.add(done);
    });
    return this.#isLinked(); // read again: the wait's tellings moved it
  }

  #isLinked(): boolean {
    return this.#link === 'linked';
  }

  #wake(): void {
    for (const done of [...this.#linkWaiters]) done();
  }

  /**
   * Rows whose tag is N: the ones in hand where under `rowsMs` old, else the ask in flight where its tag is N, else a new
   * ask once the one in flight (another N's) has settled. One ask at a time.
   */
  async #rowsNow(epoch: number): Promise<RowsRead> {
    for (;;) {
      if (epoch !== this.#epoch) return { ok: false, why: 'enrollment' };
      const n = this.#n;
      const held = this.#rows;
      if (held !== null && held.tag === n && this.#deps.now() - held.at < this.#timing.rowsMs) return { ok: true, rows: held };
      const ask = this.#ask;
      if (ask !== null) {
        const read = await ask.done;
        if (ask.tag === n) return read;
        continue;
      }
      return this.#startAsk(n, epoch).done;
    }
  }

  #startAsk(tag: number, epoch: number): { tag: number; done: Promise<RowsRead> } {
    const at = this.#deps.now();
    const ask = {
      tag,
      done: this.#deps.source.fresh().then(
        (listing): RowsRead => {
          if (epoch !== this.#epoch) return { ok: false, why: 'enrollment' };
          if (!listing.ok) return { ok: false, why: listing.why };
          const rows: Rows = { tag, at, listing: ++this.#listings, readAt: listing.readAt, rows: listing.rows };
          this.#rows = rows;
          return { ok: true, rows };
        },
        (): RowsRead => ({ ok: false, why: 'failed' }),
      ),
    };
    this.#ask = ask;
    void ask.done.then(() => {
      if (this.#ask === ask) this.#ask = null;
    });
    return ask;
  }

  /** What is kept, read once under the enrollment held; a pace begun now where none was (`churn` from C now). */
  #paceNow(c?: string): FleetPace {
    this.#load();
    if (this.#pace === null) {
      this.#pace = { v: 1, churn: { value: c ?? this.#digests(this.#machine ?? []).c, at: this.#deps.now(), trail: null }, owed: { session: 0, channel: 0 }, basis: '', sessions: {}, channels: {} };
      this.#save();
    }
    return this.#pace;
  }

  /** What is kept, read once an enrollment is held (again after it changes, or while none was held at the last look). */
  #load(): void {
    if (this.#loaded && this.#of !== null) return;
    let read: ReturnType<FleetReaderDeps['kept']['read']>;
    try {
      read = this.#deps.kept.read();
    } catch {
      read = null;
    }
    if (this.#loaded && read === null) return; // still none held: what is in memory stands
    this.#loaded = true;
    this.#of = read?.of ?? null;
    this.#pace = read?.pace ?? null;
  }

  #save(): void {
    if (this.#of === null || this.#pace === null) return;
    try {
      this.#deps.kept.write(this.#of, this.#pace);
      this.#logged.delete('kept');
    } catch (error) {
      if (this.#once('kept')) this.#deps.log(`endpoint: fleet-kept.json could not be written (${(error as Error).message}); the pace is kept in memory`);
    }
  }

  /** The churn's timers: the end of the gap where C has moved since the mark let through, and the trailing read. */
  #armChurn(c: string): void {
    const pace = this.#pace;
    if (pace === null || this.#stopped) return;
    const now = this.#deps.now();
    if (c !== pace.churn.value && this.#churnTimer === null) {
      this.#churnTimer = setTimeout(() => {
        this.#churnTimer = null;
        this.#tell('session');
      }, Math.max(0, pace.churn.at + this.#timing.churnMs - now));
      this.#churnTimer.unref?.();
    }
    if (pace.churn.trail !== null && this.#trailTimer === null) {
      this.#trailTimer = setTimeout(() => {
        this.#trailTimer = null;
        this.#tell('session');
      }, Math.max(0, pace.churn.trail - now));
      this.#trailTimer.unref?.();
    }
  }

  /** A session held with no row yet, or whose row's channels lag its record: read for again `arrivalMs` later, twice at most. */
  #arrivalsFor(sessions: readonly string[]): void {
    const now = new Set(sessions);
    for (const session of [...this.#arrived.keys()]) if (!now.has(session) && !this.#arrivals.has(session)) this.#arrived.delete(session);
    for (const session of now) {
      const tries = this.#arrived.get(session) ?? 0;
      if (tries >= 2 || this.#arrivals.has(session)) continue;
      this.#arrived.set(session, tries + 1);
      const timer = setTimeout(() => {
        this.#arrivals.delete(session);
        const pace = this.#paceNow();
        pace.owed.session += 1;
        this.#rows = null; // the row it waits for is in no listing in hand
        this.#save();
        this.#tell('session');
      }, this.#timing.arrivalMs);
      timer.unref?.();
      this.#arrivals.set(session, timer);
    }
  }

  /** A channel that could not be shown and has no copy: read for again, `arrivalMs` at first and doubling to `channelMs`. */
  #retryShows(missing: boolean): void {
    if (!missing) {
      this.#showTries = 0;
      return;
    }
    if (this.#showTimer !== null) return;
    this.#showTries += 1;
    this.#showTimer = setTimeout(
      () => {
        this.#showTimer = null;
        this.#paceNow().owed.channel += 1;
        this.#save();
        this.#tell('channel');
      },
      Math.min(this.#timing.channelMs, this.#timing.arrivalMs * 2 ** Math.min(this.#showTries - 1, 20)),
    );
    this.#showTimer.unref?.();
  }

  #clearTimers(): void {
    for (const timer of [this.#settle, this.#churnTimer, this.#trailTimer, this.#showTimer, ...this.#arrivals.values()]) if (timer !== null) clearTimeout(timer);
    this.#settle = this.#churnTimer = this.#trailTimer = this.#showTimer = null;
    this.#arrivals.clear();
  }

  #once(key: string): boolean {
    if (this.#logged.has(key)) return false;
    this.#logged.add(key);
    return true;
  }
}

const isoOf = (readAt: string, now: number): string => {
  const at = Date.parse(readAt);
  return new Date(Number.isFinite(at) ? at : now).toISOString();
};

const agesOf = (kept: FleetPace['sessions'][string]): Ages => {
  const ages: Ages = { read_at: kept.read_at };
  for (const age of AGES) if (kept[age] !== undefined) ages[age] = kept[age];
  return ages;
};
