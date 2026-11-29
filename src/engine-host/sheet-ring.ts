// The question sheet's ring in the engine host (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V and
// "When MAWS rings"; F35, F36). The spine's teller says what each session's sheet shows owed (`engine.sheetOwed`, a
// level told whole); the host decides when to write, from facts it alone holds at the instant of writing. Two parts, both
// free of the engine and of any clock but the one they are given:
//
// - `SheetOwed`, one for the engine host: the table as last told, each session's `main` (answers pending for the main
//   conversation, which a ring is for) and `rest` (what a start would also hand it), and each session's Stop's hold, kept
//   in memory and in the session's state file, so it outlasts a process, the host and mawsd. The hold grows by `main` and
//   `rest` where a Stop is accepted, and ends only where a person's message is written to the engine.
// - `SheetRinger`, one for each EngineSession (one for each launch and each adoption, so its budgets are one process's):
//   the predicate, read in order in one synchronous stretch that ends in the write; the ring not yet ended, followed to
//   its end from the engine's own rows; the two budgets and the deadline. Every fact that resets a budget is applied where
//   it arrives (`mainChanged`, the ends), and `consider()` only reads. Nothing here asks across a process boundary, so no
//   reply is waited for in order to ring; the timers are there so that a call nobody thought of costs a wait, not a ring.
//
// MAWS keeps nothing else of a delivery: whatever becomes of the frame, the outcome is landed by the tool or still
// pending, and the next table says which.
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import type { COMMAND_LIFECYCLE_STATES } from '@shared/graph/enums';
import type { SessionStateStore } from '@shared/engine/session-state-store';
import { RECHECK_MS, RING_BARE_MAX, RING_STILL_MAX, RING_STILL_MS } from '@shared/maws/sheet-ring';

export type CommandLifecycleState = (typeof COMMAND_LIFECYCLE_STATES)[number];

/** The ringer's clock: `after` arms one callback and answers its cancel. */
export interface RingerClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

export const realClock: RingerClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    (timer as { unref?: () => void }).unref?.();
    return () => clearTimeout(timer);
  },
};

export interface OwedRow {
  appSessionId: AppSessionId;
  main: string[];
  rest: string[];
}

interface Owed {
  main: ReadonlySet<string>;
  rest: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((key) => b.has(key));

/**
 * The table and the holds, for the whole engine host. A session's hold is in memory once it was loaded from the store
 * (by `tell` for a session the table names, or by `attach`); a change before its load finished is kept over what the
 * load reads: a Stop's keys join it, and a person's message empties it whatever the file held.
 */
export class SheetOwed {
  private table = new Map<AppSessionId, Owed>();
  private readonly holds = new Map<AppSessionId, Set<string>>();
  private readonly loads = new Map<AppSessionId, Promise<void>>();
  private readonly early = new Map<AppSessionId, { ended: boolean; added: Set<string> }>(); // changes while a load runs
  private readonly ringers = new Map<AppSessionId, SheetRinger>();
  private readonly unreadable = new Set<AppSessionId>(); // the branch review, finding 4: a read failed; unknown until one succeeds

  constructor(private readonly deps: { store: Pick<SessionStateStore, 'loadSheetHold' | 'saveSheetHold'>; log(line: string): void }) {}

  /** Replaces the table; tells each attached ringer whose `main` changed; answers once every named hold is read or found unreadable. */
  async tell(sessions: OwedRow[]): Promise<{ held: AppSessionId[]; unknown: AppSessionId[] }> {
    const next = new Map<AppSessionId, Owed>();
    for (const row of sessions) next.set(row.appSessionId, { main: new Set(row.main), rest: new Set(row.rest) });
    const before = this.table;
    this.table = next;
    for (const id of new Set([...before.keys(), ...next.keys()])) {
      const was = before.get(id)?.main ?? NONE;
      const now = next.get(id)?.main ?? NONE;
      if (sameSet(was, now)) continue;
      const ringer = this.ringers.get(id);
      if (!ringer) continue;
      ringer.mainChanged([...was].some((key) => !now.has(key)), [...now].some((key) => !was.has(key)));
      ringer.consider();
    }
    await Promise.all([...next.keys()].map((id) => this.loaded(id)));
    const held: AppSessionId[] = [];
    const unknown: AppSessionId[] = [];
    for (const [id, owed] of next) { // this table's word, whatever a later table replaced it with meanwhile
      const keys = [...owed.main, ...owed.rest];
      if (keys.length === 0) continue;
      const hold = this.holds.get(id);
      // the branch review, finding 4, and its narrow confirmation (item 3): a hold that could not be read may or may not
      // hold any of it, so the session is answered `unknown`, which the teller reads as a start to try again later,
      // spending nothing; it is never rung until a read succeeds
      if (hold === undefined) unknown.push(id);
      else if (keys.every((key) => hold.has(key))) held.push(id);
    }
    return { held, unknown };
  }

  /** `holdKnown`: the hold is in memory; false while its read has not succeeded, which a read of an unreadable one retries. */
  of(appSessionId: AppSessionId): { main: ReadonlySet<string>; rest: ReadonlySet<string>; hold: ReadonlySet<string>; holdKnown: boolean } {
    const owed = this.table.get(appSessionId);
    const hold = this.holds.get(appSessionId);
    if (hold === undefined && this.unreadable.has(appSessionId)) void this.loaded(appSessionId);
    return { main: owed?.main ?? NONE, rest: owed?.rest ?? NONE, hold: hold ?? NONE, holdKnown: hold !== undefined };
  }

  /** A launch's or an adoption's ringer; resolves once the session's hold is in memory, and the ringer may then ring. */
  async attach(appSessionId: AppSessionId, ringer: SheetRinger): Promise<void> {
    this.ringers.set(appSessionId, ringer);
    await this.loaded(appSessionId);
    if (this.ringers.get(appSessionId) === ringer) ringer.attached();
  }

  /** The process exited: its ringer is no longer told. */
  detach(appSessionId: AppSessionId, ringer: SheetRinger): void {
    if (this.ringers.get(appSessionId) === ringer) this.ringers.delete(appSessionId);
  }

  /** A Stop accepted (or an aborted end nobody accounts for): the hold grows by `main` and `rest`, in this call; then saved. */
  stopAccepted(appSessionId: AppSessionId): void {
    const owed = this.table.get(appSessionId);
    const keys = owed ? [...owed.main, ...owed.rest] : [];
    const hold = this.holds.get(appSessionId);
    if (hold === undefined) {
      const early = this.earlyOf(appSessionId);
      for (const key of keys) early.added.add(key);
      void this.loaded(appSessionId); // saved once the file's keys are joined to these
      return;
    }
    const size = hold.size;
    for (const key of keys) hold.add(key);
    if (hold.size !== size) this.save(appSessionId, hold);
  }

  /** A person's message written to the engine: the hold is emptied, in this call; then saved. */
  personWrote(appSessionId: AppSessionId): void {
    const hold = this.holds.get(appSessionId);
    if (hold === undefined) {
      const early = this.earlyOf(appSessionId);
      early.ended = true;
      early.added.clear();
      void this.loaded(appSessionId);
      return;
    }
    if (hold.size === 0) return;
    hold.clear();
    this.save(appSessionId, hold);
  }

  private earlyOf(appSessionId: AppSessionId): { ended: boolean; added: Set<string> } {
    let early = this.early.get(appSessionId);
    if (!early) this.early.set(appSessionId, (early = { ended: false, added: new Set() }));
    return early;
  }

  private loaded(appSessionId: AppSessionId): Promise<void> {
    if (this.holds.has(appSessionId)) return Promise.resolve();
    let load = this.loads.get(appSessionId);
    if (load) return load;
    load = (async () => {
      // the branch review, finding 4: a read that fails (the store answers a missing file as an empty hold, and rejects
      // only for an error) leaves the hold unknown, not empty: no ring and `held` for the session until a read succeeds;
      // `of` and the next `tell`, `attach` or Stop read it again. A person's message written meanwhile empties it whatever
      // the file held, so that hold is known.
      let stored: string[] | null;
      try {
        stored = await this.deps.store.loadSheetHold(appSessionId);
      } catch (error) {
        stored = null;
        if (!this.unreadable.has(appSessionId)) this.deps.log(`${appSessionId}: the sheet's hold could not be read; nothing is rung for it until a read succeeds: ${messageOf(error)}`);
      }
      this.loads.delete(appSessionId);
      const early = this.early.get(appSessionId);
      if (stored === null && early?.ended !== true) {
        this.unreadable.add(appSessionId);
        return;
      }
      this.unreadable.delete(appSessionId);
      this.early.delete(appSessionId);
      const hold = new Set(early?.ended ? [] : (stored ?? []));
      for (const key of early?.added ?? []) hold.add(key);
      this.holds.set(appSessionId, hold);
      if (early && (early.ended ? stored === null || stored.length > 0 || hold.size > 0 : early.added.size > 0)) this.save(appSessionId, hold);
    })();
    this.loads.set(appSessionId, load);
    return load;
  }

  private save(appSessionId: AppSessionId, hold: ReadonlySet<string>): void {
    this.deps.store.saveSheetHold(appSessionId, [...hold]).catch((error: unknown) => this.deps.log(`${appSessionId}: the sheet's hold was not saved; it holds in memory: ${messageOf(error)}`));
  }
}

/** What the ringer reads of its process and session; each is read at the instant `consider()` reads it. */
export interface SheetRingerDeps {
  of(): { main: ReadonlySet<string>; hold: ReadonlySet<string>; holdKnown: boolean };
  /**
   * Row 2: the launch is a sheet launch (its spawn row names MAWS_QUESTION_SHEET) and its process shows sminos's tool
   * (`mcp_status`, M2's P8). `unknown` while no answer of `mcp_status` is in: the ringer then asks for one (`askEvidence`)
   * on row 7's schedule, and the answer's noting considers again.
   */
  sheetLaunch(): 'yes' | 'no' | 'unknown';
  askEvidence(): void;
  ready(): boolean; // the process is ready and the queue may write
  busy(): boolean; // the queue's `ringWaits()` (the branch review, finding 1): a person's message accepted and not yet the engine's turn, or that turn open; a steer unflushed
  stopOwns(): boolean; // a Stop is in its withdrawal, or its interrupted turn has not ended
  write(): Promise<void>; // the ring, as the host's own steer; the queue calls `registered` inside it, before the frame
  clock: RingerClock;
  log(line: string): void;
}

type RingEnd = 'dropped' | 'gone' | 'stopped' | 'ran';

/** One process's ringer: the predicate, the ring not yet ended, the two budgets and the deadline. */
export class SheetRinger {
  // `changes` and `progress` as they stood when the ring was written (M4 fix wave 1): its end charges `ran`, and a failed
  // write takes `still` back, only if the table has not moved since
  private ring: { uuid: MessageUuid | null; started: boolean; completed: boolean; changes: number; progress: number } | null = null;
  private changes = 0; // tables that changed `main` (a key lost or gained)
  private progress = 0; // tables in which `main` lost a key
  private still = 0; // rings written since `main` last lost or gained a key
  private deadline = 0; // no ring before this time
  private ran = false; // the last ring's turn ran the model, and no key has left `main` since
  private bare = 0; // rings of this process that ran the model and landed nothing
  private ready = false; // the hold is in memory (SheetOwed.attach); before it nothing is written
  private over = false; // the process exited
  private exhausted = false; // `bare` reached its bound (said once)
  private cancelTimer: (() => void) | null = null;
  private timerKind: 'deadline' | 'recheck' | null = null;
  private recheckMs: number = RECHECK_MS.first;

  constructor(private readonly deps: SheetRingerDeps) {}

  /** The hold is in memory: from now on the predicate is read. */
  attached(): void {
    this.ready = true;
    this.consider();
  }

  /** The predicate, rows 1 to 8 of "When MAWS rings", in order; it ends in the write or in nothing. */
  consider(): void {
    if (this.over || !this.ready) return;
    const { main, hold, holdKnown } = this.deps.of();
    if (main.size === 0) return this.stop(); // 1: nothing owed to the main conversation (a dismissal is in no table)
    const evidence = this.deps.sheetLaunch();
    if (evidence === 'no') return this.stop(); // 2: never for this process
    if (evidence === 'unknown') {
      if (this.timerKind === 'recheck') return; // asked on row 7's schedule, never ahead of its wait (M4 fix wave 1)
      this.deps.askEvidence();
      return this.recheck();
    }
    if (!holdKnown) return this.recheck(); // the branch review, finding 4: the hold's read failed; each pass reads it again
    if ([...main].every((key) => hold.has(key))) return this.stop(); // 3: all of it is the Stop's hold
    if (this.still >= RING_STILL_MAX) return this.stop(); // 4: the last ring until `main` changes was written
    const now = this.deps.clock.now();
    if (now < this.deadline) return this.arm('deadline', this.deadline - now); // 5
    if (this.ran) { // 6: the last ring ran the model and landed nothing; counted here, before the next is written
      this.ran = false;
      this.bare += 1;
    }
    if (this.bare >= RING_BARE_MAX) {
      if (!this.exhausted) this.deps.log(`sheet ring: ${this.bare} rings ran the model and landed nothing; this process is rung no more`);
      this.exhausted = true;
      return this.stop();
    }
    if (!this.deps.ready() || this.deps.busy() || this.deps.stopOwns() || this.ring !== null) return this.recheck(); // 7
    this.stop(); // 8: the write; `still` and `ring` before it
    this.recheckMs = RECHECK_MS.first;
    this.still += 1;
    const ring = { uuid: null as MessageUuid | null, started: false, completed: false, changes: this.changes, progress: this.progress };
    this.ring = ring;
    this.deps.log(`sheet ring: written (${main.size} owed to the main conversation, ring ${this.still} since it changed)`);
    this.deps.write().catch((error: unknown) => {
      if (this.ring !== ring) return; // its end was read before the write's promise settled
      this.ring = null;
      if (ring.changes === this.changes) this.still -= 1; // a table since has already set `still` afresh
      this.deps.log(`sheet ring: not written: ${messageOf(error)}`);
      this.recheck();
    });
  }

  /** From the table's arrival, before its `consider()`: `main` lost a key, gained one, or both. */
  mainChanged(lost: boolean, gained: boolean): void {
    if (!lost && !gained) return;
    this.changes += 1;
    this.still = 0;
    this.deadline = this.deps.clock.now();
    if (lost) {
      this.progress += 1;
      this.bare = 0;
      this.ran = false;
      this.exhausted = false;
    }
  }

  /** From the queue, inside the write and before the frame: the ring's uuid. */
  registered(messageUuid: MessageUuid): void {
    if (this.ring !== null && this.ring.uuid === null) this.ring.uuid = messageUuid;
  }

  /** The engine's `command_lifecycle` for a frame: `started` and `completed` mark the ring; a drop before start ends it. */
  lifecycle(messageUuid: MessageUuid, state: CommandLifecycleState): void {
    const ring = this.ring;
    if (ring === null || ring.uuid !== messageUuid) return;
    if (state === 'started') ring.started = true;
    else if (state === 'completed') ring.completed = true;
    else if (state === 'cancelled' || state === 'discarded' || state === 'refused') this.ended(ring.started ? 'stopped' : 'gone');
  }

  /** The hook's drop of the ring that is started: the warning whose reason is SHEET_RING_DROP. */
  dropped(): void {
    if (this.ring !== null && this.ring.started) this.ended('dropped');
  }

  /** A main turn's end: the ring's when it names the ring or comes while the ring is marked completed. */
  turnEnded(userMessageUuids: readonly MessageUuid[], numTurns: number, aborted: boolean): void {
    const ring = this.ring;
    if (ring === null || !(ring.completed || (ring.uuid !== null && userMessageUuids.includes(ring.uuid)))) return;
    this.ended(aborted || numTurns === 0 ? 'stopped' : 'ran');
  }

  /** An adopter's: the ring its journal names, unstarted or (M5) started with no end yet, the host's own kind, whose end this ringer follows. */
  restore(messageUuid: MessageUuid, started = false): void {
    this.ring = { uuid: messageUuid, started, completed: false, changes: this.changes, progress: this.progress };
    this.still = Math.max(this.still, 1);
  }

  /** The process exited: the timer is cleared and nothing more is written. */
  end(): void {
    this.over = true;
    this.stop();
  }

  /** The ring the engine has started and that has not ended, whose drop the tool's warning would be; else null. */
  get startedRing(): MessageUuid | null {
    return this.ring !== null && this.ring.started ? this.ring.uuid : null;
  }

  // The ring's end is applied here and nothing is written: the caller has the queue consider its head first (a person's
  // message waiting goes before another ring), then considers the ringer (M4 fix wave 1). A wait that follows is the
  // ringer's own timer's. A ring that ran charges `ran` only if `main` lost no key since it was written: a key that left
  // is what the ring landed.
  private ended(end: RingEnd): void {
    const ring = this.ring!;
    this.ring = null;
    if (end === 'ran' && ring.progress === this.progress) this.ran = true;
    const now = this.deps.clock.now();
    this.deadline = this.still >= 1 && this.still <= RING_STILL_MS.length ? now + RING_STILL_MS[this.still - 1] : now;
    this.deps.log(`sheet ring: ended ${end}`);
    if (this.deadline > now && !this.over && this.ready) this.arm('deadline', this.deadline - now);
  }

  // Row 7's timer: one at a time, 2 s, doubling to a minute while the row keeps failing
  private recheck(): void {
    if (this.timerKind === 'recheck') return;
    const ms = this.recheckMs;
    this.recheckMs = Math.min(this.recheckMs * 2, RECHECK_MS.cap);
    this.arm('recheck', ms);
  }

  private arm(kind: 'deadline' | 'recheck', ms: number): void {
    this.cancelTimer?.();
    this.timerKind = kind;
    const cancel = this.deps.clock.after(ms, () => {
      if (this.cancelTimer !== cancel) return;
      this.cancelTimer = null;
      this.timerKind = null;
      this.consider();
    });
    this.cancelTimer = cancel;
  }

  // A row before 7 stops the pass: no timer, and row 7's wait starts again from its first
  private stop(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.timerKind = null;
    if (this.ring === null) this.recheckMs = RECHECK_MS.first;
  }
}

/**
 * An adoption's read of the rings its journal holds (§V): a `sheet_ring` row names a ring's uuid and the `out` row of that
 * uuid wrote it. A ring the journal shows neither started nor dropped (any lifecycle past `queued`: a drop by the tool
 * follows its `started`), withdrawn or abandoned (a `queue` row), nor named by a main-lane result (`ended`) is still the
 * host's, unstarted. M5's fix wave 1: one the engine started that no last lifecycle (`completed`, a drop) nor result has
 * ended is the host's too, started: its run publishes no turn until its echo (§Y).
 */
export class SheetRingFold {
  private readonly rings: MessageUuid[] = [];
  private readonly written = new Set<string>();
  private readonly past = new Set<string>();
  private readonly begun = new Set<string>(); // M5: started, its last lifecycle not yet read

  push(row: JournalRow): void {
    const f = (row.frame ?? {}) as Record<string, unknown>;
    if (row.direction === 'meta') {
      if (f.event === 'sheet_ring' && typeof f.messageUuid === 'string') this.rings.push(f.messageUuid as MessageUuid);
      else if (f.event === 'queue' && (f.action === 'cancel' || f.action === 'abandon') && typeof f.messageUuid === 'string') this.past.add(f.messageUuid);
    } else if (row.direction === 'out') {
      if (f.type === 'user' && typeof f.uuid === 'string') this.written.add(f.uuid);
    } else if (f.type === 'command_lifecycle' && typeof f.command_uuid === 'string' && f.state !== 'queued') {
      this.past.add(f.command_uuid);
      if (f.state === 'started') this.begun.add(f.command_uuid);
      else this.begun.delete(f.command_uuid);
    }
  }

  /** M5: the rings the engine started that neither a last lifecycle nor a main-lane result (`ended`) has ended. */
  started(ended: ReadonlySet<string>): MessageUuid[] {
    return this.rings.filter((uuid) => this.written.has(uuid) && this.begun.has(uuid) && !ended.has(uuid));
  }

  unstarted(ended: ReadonlySet<string>): MessageUuid[] {
    return this.rings.filter((uuid) => this.written.has(uuid) && !this.past.has(uuid) && !ended.has(uuid));
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
