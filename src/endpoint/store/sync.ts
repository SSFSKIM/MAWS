// One kind's sync with the hub (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1, "A pass"): the machine
// pushes what it holds and the hub asks for what it lacks (the composite's section 3; H0's store-sync.ts).
//
// A pass, one at a time for the kind. (1) The stamp: where it is the one the held list was made under, the held list is
// the candidate and nothing is read; otherwise the kind is read. The candidate's `readOnly` is the policy's as it is
// now. (2) Where the pass was not forced and the candidate is the list last sent on this link, and that list finished,
// the pass stops (a read that changed nothing takes its stamp as the held one, so it is not made again). The list last
// sent is noted when its call starts: the hub installs a list before its records, so a list that may have reached it is
// its list whether or not the answer came back. (3) The list goes under the link's next number. (4) Records it wants
// are sent from a read (the pass's own, or one made now). (5) In the kind's order, in batches within a call. (6) Each
// file a taken record lacks, one at a time, yielding to a pass asked for meanwhile. Before each list sent again, each
// batch and each file the stamp is asked again, and once more for a file once it is open, immediately before its PUT
// (opening it awaits): nothing more goes from a read the source has moved on from (a record withdrawn, or whose
// owners narrowed, would reach the hub as it was read). This holds only for a kind whose read is bound to its stamp
// (kind.ts, on `read`): a stamp that is the same again proves nothing of a moment between. A stamp moved asks for a
// pass, which reads again at once and is no failure, up to `repass` times in a row with nothing sent between; past
// that, and for a stamp that cannot be told (null), the pass fails, so the backoff paces a source that moves faster
// than a round trip and a kind that keeps answering null. (7) A whole list has finished when everything wanted was
// taken and every file was sent or is a hole; a stream list only once it was answered with nothing wanted, sent again
// for that after its records went, at most `repass` times. (8) A finished list becomes the held list, in memory and on
// disk.
//
// The spine is loaded only for a difference: `read` is called only where the stamp is not the held list's, or the hub
// wants a record the machine has no reason of its own to lack. A unit daemon re-executes after every release of the
// spine (src/mawsd/spine-seam.ts), so a read at every start would load the spine at every start. A pass that failed for
// a stamp keeps its backoff on disk, so a daemon started again does not read again for that stamp before its wait is
// over (`retry`, as src/mawsd/sheet-watch.ts keeps its own).
//
// A hole is a file a taken record lacks that this machine could not send for a reason of its own (not held, its bytes
// or size not the record's, over the bound). It does not hold a list's finish and is not forgotten: it is tried again
// alone, on the link where its record was taken, until its file is sent or no list names any of its records under the
// digest it was taken at. A hole is a hash with every record that names it, not one: a file two records lack stays
// owed while either does.
//
// A file a record may lack is owed from before its records call goes until a PUT settles it: the hub counts a stream
// record taken toward its stream's digest whether or not its files came, so a pass that yields to another before its
// files, a PUT that fails for the network, or a records answer that is lost would otherwise leave a file the next list
// does not want and nothing to send it. An owed file the hub has not said it lacks (`lacked` false) is kept as a hole
// is and tried the same way; a `not-wanted` for it is the answer expected, and nothing is read for it.
//
// One queue runs the kind's work, one item at a time: a pass, and the tries of its holes. So one file moves at a time,
// and a list asked for meanwhile goes before the next file, whether a pass or a hole's try was sending it.
//
// The kept backoff is two deadlines, read from `retry` at every pass and never from a timer alone: a pass that failed
// for a stamp holds every pass of that stamp until it is over; a want of only holes' files holds only the read, which
// the link then owes, and once that is over the next pass sends its list again and reads. A pass that finds nothing to
// do leaves both standing, and its timer is set again from them. A read made pays what was owed; the deadline stays
// on disk with its tries while a hole stands, so a restart that meets the same want waits for that deadline, not a new
// one, and the wait grows with each read.
//
// Every call captures the link's epoch, and its result is dropped once the epoch has moved: nothing is sent again under
// a link that ended. Every answer is held to its guard and to its call. Nothing logs content: of an error a kind threw,
// the log says only that it was thrown, since its name and message are the kind's and may quote a record.
import {
  canonicalize,
  isStoreBytesAnswer,
  isStoreListAnswer,
  isStoreRecordsAnswer,
  recordDigest,
  STORE_PATHS,
  STORE_RECORDS_MAX,
  storeCallFits,
  type Hex64,
  type StoreRecord,
  type StoreRecordsCall,
  type StoreRecordTaken,
} from 'org-protocol';
import type { HubDeps } from '../hub-http';
import type { HubTarget } from '../hub-link';
import { putFile, storeCall } from './calls';
import type { StoreKind } from './kind';
import { answers, listOf, prepare, wanted, withReadOnly, type ListBody, type Prepared } from './list';
import { backoffMs, jittered, type StoreTiming } from './timing';

/** A pass's reasons: `forced` (a link newly named, a `store-ask` with `lists`) sends the list even where nothing moved; `lists`: the hub said it holds no list. */
export type PassFlags = { forced?: boolean; lists?: boolean };

/** What is kept of a kind across a restart (`store-synced.json`'s entry): its last finished list, its holes and its backoff. */
export type KindKept = {
  held: { stamp: string; list: ListBody } | null;
  /** Each file owed, by its hash: its size, every record that names it (by the digest it was sent at), and whether the hub said one lacks it. */
  holes: Record<Hex64, { size: number; records: Array<{ id: string; digest: Hex64 }>; lacked: boolean }>;
  /** `what`: a pass that failed holds the whole pass for its stamp; a want of only holes' files holds only the read. */
  retry: { of: string | null; at: number; tries: number; what: 'pass' | 'read' } | null;
};

/** What a kind's sync asks of its engine. */
export type SyncContext = {
  kind: StoreKind;
  timing: StoreTiming;
  http: HubDeps;
  target(): HubTarget | null;
  readOnly(): boolean;
  hold(reason: string): () => void;
  now(): number;
  log(line: string): void;
  /** The named link, while calls may be made on it; null otherwise. */
  link(): { epoch: number; link: number } | null;
  /** The link's next list number. */
  nextList(): number;
  /** The hub said the link is not its present one: nothing more is called until a `store-ask` names a link. */
  staleLink(epoch: number): void;
  /** Something kept moved: the engine writes `store-synced.json`. */
  saved(): void;
  /** A pass found the kind's stamp moved (or could not tell): the lines of its presses still owed a verdict are read. */
  stampMoved(): void;
  /** The kind reads after a pass that could not read it, or was read anew: a press that waits on it may be judged now. */
  readable(): void;
};

/** A file owed: `records`, each record naming it by id, at the digest it was sent at; `epoch`, the link it is tried on. */
type Hole = { size: number; records: Map<string, Hex64>; lacked: boolean; epoch: number | null };
type Outcome = 'done' | 'again' | 'yield' | 'ended';
/** One item of the kind's queue: a pass (with its reasons), the holes' tries, or both. */
type Work = { pass: PassFlags | null; holes: boolean };

const merged = (a: PassFlags | null, b: PassFlags | null): PassFlags | null => (a === null && b === null ? null : { forced: a?.forced === true || b?.forced === true, lists: a?.lists === true || b?.lists === true });

const same = (a: ListBody, b: ListBody): boolean => canonicalize(a) === canonicalize(b);

export class KindSync {
  readonly #ctx: SyncContext;
  readonly #kind: StoreKind;
  #held: { stamp: string; body: ListBody } | null = null;
  readonly #holes = new Map<Hex64, Hole>();
  #retry: KindKept['retry'] = null;
  /** The list last sent on the present link (noted as its call starts), and whether it finished. */
  #sent: { epoch: number; body: ListBody; finished: boolean } | null = null;
  /** The read a pass that could not finish keeps for its retries while the stamp stands; dropped when the link ends. */
  #cache: { stamp: string; prepared: Prepared } | null = null;
  /** The last list of the kind answered on the present link: its epoch, and whether it said the kind is on. */
  #answered: { epoch: number; on: boolean } | null = null;
  /** A list or records call the hub refused as out of shape or too large: nothing is sent again for this stamp on this link. */
  #stuck: { epoch: number; stamp: string | null } | null = null;
  /** A hole's file was not wanted: the hub may have lost its record, so the next pass reads. */
  #reread = false;
  /** The last pass that asked could not read the kind. */
  #unread = false;
  #everRead = false;
  /** The epoch on which a want of only holes' files put a read off until the kept deadline: that read is owed. */
  #readOwed: number | null = null;
  /** The run of the queue going now (its number), or null; a run whose link ended is left to finish alone. */
  #active: number | null = null;
  #runs = 0;
  /** The work asked for while a run goes: done once after the item in hand, its reasons merged. */
  #again: Work | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #holeTimer: ReturnType<typeof setTimeout> | null = null;
  #holeTries = 0;
  /** Checks in a row that found the stamp moved, with nothing sent between; past `repass` the pass fails. */
  #moves = 0;
  /**
   * Files a stamp moved under while they opened, with no file sent between; past `repass` the pass fails. Counted apart
   * from `#moves`, which the check before each file resets: a source that moves during every open would otherwise read,
   * list and open again without end.
   */
  #vetoes = 0;
  readonly #logged = new Set<string>();

  constructor(ctx: SyncContext) {
    this.#ctx = ctx;
    this.#kind = ctx.kind;
  }

  /** What `store-synced.json` keeps of the kind. */
  kept(): KindKept {
    const holes: KindKept['holes'] = {};
    for (const [sha256, hole] of this.#holes) holes[sha256] = { size: hole.size, records: [...hole.records].map(([id, digest]) => ({ id, digest })), lacked: hole.lacked };
    return { held: this.#held === null ? null : { stamp: this.#held.stamp, list: this.#held.body }, holes, retry: this.#retry };
  }

  /** Takes what was kept (nothing, for a file made under another enrollment or none). */
  load(kept: KindKept | undefined): void {
    const held = kept?.held ?? null;
    this.#held = held === null ? null : { stamp: held.stamp, body: held.list };
    this.#holes.clear();
    for (const [sha256, hole] of Object.entries(kept?.holes ?? {})) {
      this.#holes.set(sha256, { size: hole.size, records: new Map(hole.records.map((r) => [r.id, r.digest])), lacked: hole.lacked, epoch: null });
    }
    this.#retry = kept?.retry ?? null;
  }

  /** Whether a list of the kind sent on the link of `epoch` was answered, and said the kind is on. */
  syncsOn(epoch: number): boolean {
    return this.saidOn(epoch) === true;
  }

  /** What the last list answered on the link of `epoch` said of the kind, on or off; null while none was. */
  saidOn(epoch: number): boolean | null {
    return this.#answered?.epoch === epoch ? this.#answered.on : null;
  }

  /** The link ended: what was tied to it goes, the timers with it. What is kept stays. */
  linkEnded(): void {
    // a pass in flight on the link that ended drops its results; the next link's pass does not wait for it
    this.#active = null;
    this.#sent = null;
    this.#cache = null;
    this.#answered = null;
    this.#stuck = null;
    this.#readOwed = null;
    this.#again = null;
    this.#holeTries = 0;
    this.#moves = 0;
    this.#vetoes = 0;
    for (const hole of this.#holes.values()) hole.epoch = null;
    this.#clearTimers();
  }

  /** Asks for a pass; one asked for while one runs runs once after it, its reasons merged. */
  request(flags: PassFlags = {}): void {
    this.#queue({ pass: flags, holes: false });
  }

  stop(): void {
    this.#clearTimers();
    this.#active = null;
    this.#again = null;
  }

  #clearTimers(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    if (this.#holeTimer !== null) clearTimeout(this.#holeTimer);
    this.#timer = null;
    this.#holeTimer = null;
  }

  /** The work asked for while this run goes (read through a call: it changes while the run awaits). */
  #waiting(): Work | null {
    return this.#again;
  }

  #queue(work: Work): void {
    if (this.#active !== null) {
      this.#again = { pass: merged(this.#again?.pass ?? null, work.pass), holes: this.#again?.holes === true || work.holes };
      return;
    }
    void this.#run(work);
  }

  async #run(work: Work): Promise<void> {
    const run = ++this.#runs;
    this.#active = run;
    let next: Work | null = work;
    try {
      while (next !== null) {
        this.#again = null;
        try {
          if (next.pass !== null) await this.#pass(next.pass);
          if (this.#active !== run) return;
          if (next.holes) {
            // a list asked for meanwhile goes first; the holes' tries follow it
            const waiting = this.#waiting();
            if (waiting?.pass) waiting.holes = true;
            else await this.#tryHoles();
          }
        } catch {
          // nothing of what was thrown is logged: a kind sets its error's name and message, and either may quote a record
          this.#ctx.log(`endpoint: the store's ${this.#kind.name} pass failed`);
        }
        if (this.#active !== run) return;
        this.#armHoles();
        next = this.#again;
      }
    } finally {
      if (this.#active === run) this.#active = null;
    }
  }

  async #pass(flags: PassFlags): Promise<void> {
    const at = this.#ctx.link();
    if (at === null) return;
    const { epoch } = at;
    const release = this.#ctx.hold('the hosted store sync');
    try {
      if (this.#timer !== null) clearTimeout(this.#timer);
      this.#timer = null;
      const stamp = await this.#stamp();
      if (!this.#live(epoch)) return;
      if (stamp === null) this.#unread = true;
      if (stamp === null || this.#held?.stamp !== stamp) this.#ctx.stampMoved();
      if (this.#stuck !== null) {
        if (this.#stuck.epoch === epoch && this.#stuck.stamp === stamp) return;
        this.#stuck = null;
      }
      // the kept backoff for this stamp: a pass that failed holds the whole pass; a want of only holes' files, the read
      const retry = this.#retry !== null && this.#retry.of === stamp ? this.#retry : null;
      const due = retry === null ? null : this.#due(retry);
      const now = this.#ctx.now();
      if (retry?.what === 'pass' && due! > now) return;
      const readDue = retry?.what === 'read' ? due : null;
      const readOnly = this.#ctx.readOnly();
      // a read asked for because a hole's file was not wanted, or a held read now due, sends its list whatever it holds
      const forced = flags.forced === true || this.#reread || (this.#readOwed === epoch && readDue !== null && now >= readDue);
      // the candidate: a read this link's pass kept for the stamp, else the held list for the stamp, else a read now
      let prepared = stamp !== null && this.#cache?.stamp === stamp ? this.#cache.prepared : null;
      const fromHeld = prepared === null && this.#held !== null && stamp !== null && this.#held.stamp === stamp && !this.#reread;
      let body: ListBody;
      if (fromHeld) body = withReadOnly(this.#held!.body, readOnly);
      else {
        if (prepared === null && readDue !== null && now < readDue) return;
        prepared ??= await this.#read(stamp, epoch);
        if (prepared === null) this.#unread = true;
        if (prepared === null || !this.#live(epoch)) return;
        body = withReadOnly(prepared.body, readOnly);
      }
      if (stamp !== null && (this.#unread || (!fromHeld && this.#everRead))) this.#ctx.readable();
      if (stamp !== null) this.#unread = false;
      if (!fromHeld) this.#everRead = true;
      if (!forced && this.#sent?.epoch === epoch && this.#sent.finished && same(body, this.#sent.body)) {
        // a read that changed nothing is not made again at the next pass: its stamp is the held one
        if (!fromHeld && stamp !== null && (this.#held?.stamp !== stamp || !same(this.#held.body, body))) {
          this.#held = { stamp, body };
          this.#ctx.saved();
        }
        return;
      }
      await this.#send(epoch, stamp, body, prepared, flags);
    } finally {
      release();
      if (this.#live(epoch)) this.#rearm();
    }
  }

  async #stamp(): Promise<string | null> {
    try {
      return await this.#kind.stamp();
    } catch {
      return null;
    }
  }

  #live(epoch: number): boolean {
    return this.#ctx.link()?.epoch === epoch;
  }

  /**
   * A whole read made ready to send, or null where none is to be had now: the read failed, answered null, or makes no
   * list (a record out of shape, a bound passed), each of which falls to the backoff.
   */
  async #read(stamp: string | null, epoch: number): Promise<Prepared | null> {
    if (stamp !== null && this.#cache?.stamp === stamp) return this.#cache.prepared;
    let read;
    try {
      read = await this.#kind.read();
    } catch {
      if (!this.#live(epoch)) return null;
      this.#fail(stamp, 'its read failed');
      return null;
    }
    if (!this.#live(epoch)) return null;
    if (read === null) {
      this.#fail(stamp, 'its read gave nothing');
      return null;
    }
    const prepared = prepare(this.#kind, read);
    if ('error' in prepared) {
      this.#fail(stamp, `its read makes no list: ${prepared.error}`, `bounds:${stamp}`);
      return null;
    }
    this.#reread = false;
    this.#readOwed = null;
    if (stamp !== null) this.#cache = { stamp, prepared };
    return prepared;
  }

  #due(retry: NonNullable<KindKept['retry']>): number {
    return retry.at + backoffMs(this.#ctx.timing.retry, retry.tries);
  }

  /**
   * The pass failed for `stamp`: its backoff grows and is kept, and its retry is armed now, from the wait just counted.
   * The pass's end arms one only while the deadline is still ahead, so a slow write of what is kept between the two must
   * not leave the failure with no retry at all.
   */
  #fail(stamp: string | null, why: string, once?: string): void {
    const tries = this.#retry?.of === stamp ? this.#retry.tries + 1 : 1;
    this.#retry = { of: stamp, at: this.#ctx.now(), tries, what: 'pass' };
    this.#moves = 0;
    this.#vetoes = 0;
    const wait = backoffMs(this.#ctx.timing.retry, tries);
    this.#arm(wait);
    this.#ctx.saved();
    if (once === undefined || this.#once(once)) this.#ctx.log(`endpoint: the store's ${this.#kind.name} pass: ${why}; tried again in ${Math.round(wait / 1000)} s`);
  }

  /** A pass is asked for when the kept backoff's deadline comes, where one is still ahead and a pass owes it. */
  #rearm(): void {
    const retry = this.#retry;
    if (retry === null) return;
    const epoch = this.#ctx.link()?.epoch;
    if (retry.what === 'read' && this.#readOwed !== epoch && !this.#reread) return;
    const wait = this.#due(retry) - this.#ctx.now();
    if (wait > 0) this.#arm(wait);
  }

  /** A pass asked for in `wait` ms (with jitter), in place of any asked for before. */
  #arm(wait: number): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.request();
    }, jittered(wait));
    this.#timer.unref?.();
  }

  #once(key: string): boolean {
    if (this.#logged.has(key)) return false;
    this.#logged.add(key);
    return true;
  }

  /** Steps (3) to (8): the list, then what it wants, until it has finished, failed, been refused, or yielded. */
  async #send(epoch: number, stamp: string | null, first: ListBody, held: Prepared | null, flags: PassFlags): Promise<void> {
    let body = first;
    let prepared = held;
    let repasses = 0;
    const repass = (why: string): boolean => {
      repasses += 1;
      if (repasses <= this.#ctx.timing.repass) return true;
      this.#fail(stamp, why);
      return false;
    };
    for (let again = false; ; again = true) {
      // a list sent again (after `stale-list` or `list-reused`, a record not taken, a stream that still differs) goes only
      // while the stamp is the one its read was made at: one the source moved on from would name a record as it was read,
      // for owners it may have no more (MAWS #1081); moved, a fresh pass reads, as before an upload. A stamp found unchanged here
      // resets no count: nothing was taken since, and a hub that refuses every list while the source moves now and then
      // must still meet the `repass` bound across the passes it asks for
      if (again) {
        const now = await this.#stamp();
        if (!this.#live(epoch)) return;
        if (now === null || now !== stamp) {
          this.#movedTo(now, stamp, flags);
          return;
        }
      }
      const at = this.#ctx.link();
      const target = this.#ctx.target();
      if (at === null || at.epoch !== epoch || target === null) return;
      this.#closeHoles(body, prepared);
      const list = listOf(body, at.link, this.#ctx.nextList());
      this.#sent = { epoch, body, finished: false };
      const result = await storeCall(this.#ctx.http, target, STORE_PATHS.list, list);
      if (!this.#live(epoch)) return;
      if (!result.ok) {
        if ('refused' in result) {
          if (result.refused === 'stale-link') {
            this.#ctx.log(`endpoint: the hub answered the store's ${this.#kind.name} list stale-link; nothing more is sent until it names a link`);
            this.#ctx.staleLink(epoch);
            return;
          }
          if (result.refused === 'stale-list' || result.refused === 'list-reused') {
            if (repass(`the hub answered its list ${result.refused}`)) continue;
            return;
          }
          if (result.refused === 'bad-shape' || result.refused === 'too-large') return this.#refusedBody(epoch, stamp, `list ${result.refused}`);
        }
        return this.#fail(stamp, `its list was not answered (${'refused' in result ? result.refused : result.failed})`);
      }
      const answer = result.answer;
      if (!isStoreListAnswer(answer) || !answers(answer, list)) return this.#fail(stamp, 'the answer to its list is out of shape or names what it did not send');
      this.#answered = { epoch, on: body.status.on };
      if (answer.want.length === 0) return this.#finish(epoch, stamp, body);
      if (prepared === null) {
        // The one want not read for at once: the hub lacks only files this machine could not send, as far as either side
        // has said (it did not say `lists`, which it says only holding no list at all). The holes are tried, and the read
        // waits for the kept backoff; once it is over the read is made, and the next wait is longer.
        const holeIds = new Set([...this.#holes.values()].filter((hole) => hole.lacked).flatMap((hole) => [...hole.records.keys()]));
        const onlyHoles = !flags.lists && answer.form === 'whole' && answer.want.every((id) => holeIds.has(id));
        if (onlyHoles) {
          const kept = this.#retry?.of === stamp ? this.#retry : null;
          if (kept === null || this.#ctx.now() < this.#due(kept)) {
            if (kept === null) {
              this.#retry = { of: stamp, at: this.#ctx.now(), tries: 1, what: 'read' };
              this.#ctx.saved();
            }
            // this list stands as finished on the link (the hub lacks only those files); once the read's deadline comes
            // the next pass sends it again, and reads
            if (this.#sent?.epoch === epoch && this.#sent.body === body) this.#sent.finished = true;
            this.#readOwed = epoch;
            for (const hole of this.#holes.values()) hole.epoch = epoch;
            await this.#tryHoles();
            return;
          }
          this.#retry = { of: stamp, at: this.#ctx.now(), tries: kept.tries + 1, what: 'read' };
          this.#ctx.saved();
        }
        prepared = await this.#read(stamp, epoch);
        if (prepared === null || !this.#live(epoch)) return;
        const read = withReadOnly(prepared.body, body.status.readOnly);
        if (!same(read, body)) {
          body = read;
          continue;
        }
      }
      const outcome = await this.#upload(epoch, stamp, flags, list.link, list.list, wanted(prepared, answer));
      if (outcome === 'ended' || outcome === 'yield' || !this.#live(epoch)) return;
      if (outcome === 'done' && body.form === 'whole') return this.#finish(epoch, stamp, body);
      // a stream list finishes only once a list is answered with nothing wanted; a record not taken starts again
      if (!repass(outcome === 'done' ? 'its streams still differ' : 'a record was not taken for its list')) return;
    }
  }

  /** The hub refused a list or records call as out of shape or too large: the same body would be refused again. */
  #refusedBody(epoch: number, stamp: string | null, what: string): void {
    if (this.#once(`refused:${what}:${stamp}`)) this.#ctx.log(`endpoint: the hub refused the store's ${this.#kind.name} ${what}; nothing more is sent until its stamp moves or the link changes`);
    this.#stuck = { epoch, stamp };
  }

  /** Steps (5) and (6): the wanted records in batches, then each file a taken record lacks. */
  async #upload(epoch: number, stamp: string | null, flags: PassFlags, link: number, list: number, records: StoreRecord[]): Promise<Outcome> {
    const taken: Array<{ record: StoreRecord; digest: Hex64; lacks: Set<Hex64> }> = [];
    let again = false;
    for (const batch of batches(this.#kind.name, link, list, records)) {
      const moved = await this.#moved(epoch, stamp, flags);
      if (moved !== null) return moved;
      const target = this.#ctx.target();
      if (target === null) return 'ended';
      const call: StoreRecordsCall = { v: 1, link, list, kind: this.#kind.name, records: batch };
      // every file of these records is owed before the call goes: its answer may be lost with the records taken
      if (this.#owe(epoch, batch)) this.#ctx.saved();
      const result = await storeCall(this.#ctx.http, target, STORE_PATHS.records, call);
      if (!this.#live(epoch)) return 'ended';
      if (!result.ok) {
        if ('refused' in result && result.refused === 'stale-list') return 'again';
        if ('refused' in result && (result.refused === 'bad-shape' || result.refused === 'too-large')) {
          this.#refusedBody(epoch, stamp, `records ${result.refused}`);
          return 'ended';
        }
        this.#fail(stamp, `its records were not answered (${'refused' in result ? result.refused : result.failed})`);
        return 'ended';
      }
      const answer = result.answer;
      const sent = new Map(batch.map((record) => [record.envelope.id, record]));
      // held to its call: the link, the list and the kind it names, each record it sent answered once and none other, a
      // taken one under the digest sent, and what it lacks among that record's own files
      const fits = (taken: StoreRecordTaken): boolean => {
        const record = sent.get(taken.id);
        if (record === undefined) return false;
        if (!taken.taken) return true;
        const own = new Set(record.envelope.bytes.map((b) => b.sha256));
        return taken.digest === recordDigest(record.envelope, record.body) && taken.lacks.every((sha256) => own.has(sha256));
      };
      if (!isStoreRecordsAnswer(answer) || answer.link !== link || answer.list !== list || answer.kind !== this.#kind.name || answer.records.length !== batch.length || new Set(answer.records.map((r) => r.id)).size !== batch.length || !answer.records.every(fits)) {
        this.#fail(stamp, 'the answer to its records is out of shape or names what it did not send');
        return 'ended';
      }
      // the files go in the kind's order, the order the records were sent in, whatever order the answer gave
      const byId = new Map(answer.records.map((r) => [r.id, r]));
      let settled = false;
      for (const record of batch) {
        const r = byId.get(record.envelope.id)!;
        // what the hub said settles what was owed of the record: a file it lacks is owed, one it holds or a record it did not take is not
        if (this.#settle(record, new Set<Hex64>(r.taken ? r.lacks : []))) settled = true;
        if (r.taken) taken.push({ record, digest: r.digest, lacks: new Set(r.lacks) });
        else if (r.why === 'too-large') {
          if (settled) this.#ctx.saved();
          this.#refusedBody(epoch, stamp, 'records too-large');
          return 'ended';
        } else again = true;
      }
      if (settled) this.#ctx.saved();
    }
    if (again) return 'again';
    for (const { record, digest, lacks } of taken) {
      for (const file of record.envelope.bytes) {
        if (!lacks.has(file.sha256)) continue;
        const moved = await this.#moved(epoch, stamp, flags);
        if (moved !== null) return moved;
        // a list must not wait behind a video (one asked for during the stamp's check among them)
        if (this.#again?.pass) return 'yield';
        const sent = await this.#sendFile(epoch, { id: record.envelope.id, digest, size: file.size }, file.sha256, stamp);
        if (!this.#live(epoch)) return 'ended';
        if (sent === 'ended') return 'ended';
        if (typeof sent === 'object') {
          if (sent.fenced !== null && ++this.#vetoes > this.#ctx.timing.repass) {
            if (this.#cache?.stamp === stamp) this.#cache = null;
            this.#fail(stamp, 'its source moved while each file opened');
            return 'ended';
          }
          return this.#movedTo(sent.fenced, stamp, flags);
        }
        if (sent === 'failed') {
          this.#fail(stamp, 'a file was not taken');
          return 'ended';
        }
        if (sent === 'sent') this.#vetoes = 0;
      }
    }
    return 'done';
  }

  /**
   * Before a list sent again, a batch or a file goes from a read made at `stamp`: null where the kind's stamp is still that one. Where it
   * moved, a pass (with this one's reasons) is asked for and the upload yields to it, at most `repass` times in a row.
   * Where it cannot be told, whatever the pass's own stamp was, nothing more goes (a null that clears at once costs one
   * backoff; one that persists never turns into a pass at once after another). Either limit fails the pass for `stamp`.
   * The read kept for `stamp` goes either way: it was made after `stamp` was asked, so it may be of the moment just
   * refused, and a source back at `stamp` must be read again.
   */
  async #moved(epoch: number, stamp: string | null, flags: PassFlags): Promise<Outcome | null> {
    const now = await this.#stamp();
    if (!this.#live(epoch)) return 'ended';
    if (now !== null && now === stamp) {
      this.#moves = 0;
      return null;
    }
    return this.#movedTo(now, stamp, flags);
  }

  /** The kind's stamp found at `now`, not `stamp` (or not told): what `#moved` does then, for a file's fence as well. */
  #movedTo(now: string | null, stamp: string | null, flags: PassFlags): Outcome {
    if (this.#cache?.stamp === stamp) this.#cache = null;
    if (now === null) this.#fail(stamp, 'its stamp could not be told before an upload', `unknown:${stamp}`);
    else if (++this.#moves > this.#ctx.timing.repass) this.#fail(stamp, 'its source moved during each upload');
    else {
      this.request(flags);
      return 'yield';
    }
    return 'ended';
  }

  /**
   * One file: sent, a hole, passed over (not wanted), failed (the hub, the network), ended (the link), or fenced: once
   * its file was open, the kind's stamp was asked again immediately before the PUT and was not `stamp` (`fenced`, the
   * stamp it was; null, not told), so nothing was sent. Opening the file awaits, and a record of the read may have been
   * withdrawn or its owners narrowed meanwhile; the check before the file cannot see that.
   */
  async #sendFile(epoch: number, of: { id: string; digest: Hex64; size: number }, sha256: Hex64, stamp: string | null): Promise<'sent' | 'hole' | 'passed' | 'failed' | 'ended' | { fenced: string | null }> {
    let path: string | null;
    try {
      path = await this.#kind.open(sha256);
    } catch {
      path = null;
    }
    if (!this.#live(epoch)) return 'ended';
    if (path === null) return this.#hole(epoch, of, sha256, 'the kind does not hold it');
    const target = this.#ctx.target();
    if (target === null) return 'ended';
    const seen: { now: string | null } = { now: null };
    // a pass whose link ended asks no stamp: a kind may bind its next read to the last stamp asked
    const fence = async (): Promise<boolean> => {
      if (!this.#live(epoch)) return false;
      seen.now = await this.#stamp();
      return this.#live(epoch) && seen.now !== null && seen.now === stamp;
    };
    const put = await putFile(this.#ctx.http, target, { sha256, size: of.size, path }, this.#ctx.timing.stallMs, fence);
    if (!this.#live(epoch)) return 'ended';
    if ('fenced' in put) return { fenced: seen.now };
    if ('size' in put) return this.#hole(epoch, of, sha256, 'its size is not its record’s');
    if ('local' in put) return this.#hole(epoch, of, sha256, 'the kind does not hold it');
    if (!put.ok) {
      if ('refused' in put) {
        if (put.refused === 'not-wanted') {
          this.#holes.delete(sha256);
          return 'passed';
        }
        if (put.refused === 'hash-mismatch' || put.refused === 'too-large') return this.#hole(epoch, of, sha256, `the hub answered it ${put.refused}`);
      }
      // anything else (`bad-shape` among it, which a file whose length was checked before it went cannot explain) is the
      // call's, retried from the backoff
      return 'failed';
    }
    if (!isStoreBytesAnswer(put.answer) || put.answer.sha256 !== sha256 || put.answer.size !== of.size) return 'failed';
    if (this.#holes.delete(sha256)) this.#ctx.saved();
    return 'sent';
  }

  #hole(epoch: number, of: { id: string; digest: Hex64; size: number }, sha256: Hex64, why: string): 'hole' {
    if (this.#once(`hole:${sha256}`)) this.#ctx.log(`endpoint: a file of the store's ${this.#kind.name} record ${of.id} could not be sent (${why}); tried again`);
    const hole = this.#holes.get(sha256) ?? { size: of.size, records: new Map<string, Hex64>(), lacked: true, epoch };
    hole.records.set(of.id, of.digest);
    hole.lacked = true;
    hole.epoch = epoch;
    this.#holes.set(sha256, hole);
    this.#ctx.saved();
    return 'hole';
  }

  /** Each file of `records` owed on the link of `epoch`, under each record that names it; true where anything was added. */
  #owe(epoch: number, records: readonly StoreRecord[]): boolean {
    let added = false;
    for (const record of records) {
      const digest = recordDigest(record.envelope, record.body);
      for (const file of record.envelope.bytes) {
        const hole = this.#holes.get(file.sha256);
        if (hole === undefined) {
          this.#holes.set(file.sha256, { size: file.size, records: new Map([[record.envelope.id, digest]]), lacked: false, epoch });
          added = true;
        } else if (hole.records.get(record.envelope.id) !== digest) {
          hole.records.set(record.envelope.id, digest);
          hole.epoch = epoch;
          added = true;
        }
      }
    }
    return added;
  }

  /**
   * The hub answered `record`: of its files, those in `lacks` are owed (and lacked), the rest no longer for this record.
   * True where what is kept changed.
   */
  #settle(record: StoreRecord, lacks: ReadonlySet<Hex64>): boolean {
    let changed = false;
    for (const file of record.envelope.bytes) {
      const hole = this.#holes.get(file.sha256);
      if (hole === undefined) continue;
      if (lacks.has(file.sha256)) {
        if (!hole.lacked) changed = true;
        hole.lacked = true;
        continue;
      }
      if (!hole.records.delete(record.envelope.id)) continue;
      changed = true;
      if (hole.records.size === 0) this.#holes.delete(file.sha256);
    }
    return changed;
  }

  /** The holes of the present link tried again from the backoff, each by its file alone, in the kind's queue. */
  #armHoles(): void {
    const at = this.#ctx.link();
    if (this.#holeTimer !== null || at === null) return;
    if (![...this.#holes.values()].some((hole) => hole.epoch === at.epoch)) {
      this.#holeTries = 0;
      return;
    }
    this.#holeTimer = setTimeout(() => {
      this.#holeTimer = null;
      this.#holeTries += 1;
      this.#queue({ pass: null, holes: true });
    }, jittered(backoffMs(this.#ctx.timing.retry, this.#holeTries + 1)));
    this.#holeTimer.unref?.();
  }

  /**
   * Each hole of the present link's, its file sent alone; a list asked for meanwhile goes before the next file. A hole is
   * owed for a record of the held list, so each file goes only while the kind's stamp is the held list's: otherwise (a
   * stamp moved or not told, a record sent by a pass that did not finish) a pass is asked for, and the holes wait for it.
   */
  async #tryHoles(): Promise<void> {
    const at = this.#ctx.link();
    if (at === null) return;
    const { epoch } = at;
    const release = this.#ctx.hold('the hosted store sync');
    try {
      for (const [sha256, hole] of [...this.#holes]) {
        if (this.#again?.pass) {
          this.#again.holes = true; // the rest after the list
          return;
        }
        if (hole.epoch !== epoch || this.#holes.get(sha256) !== hole) continue;
        const now = await this.#stamp();
        if (!this.#live(epoch)) return;
        if (now === null || now !== this.#held?.stamp) {
          this.request();
          return;
        }
        if (this.#again?.pass) {
          this.#again.holes = true;
          return;
        }
        const [id, digest] = [...hole.records][0];
        const lacked = hole.lacked;
        const sent = await this.#sendFile(epoch, { id, digest, size: hole.size }, sha256, now);
        if (sent === 'ended' || !this.#live(epoch)) return;
        if (typeof sent === 'object') {
          this.request();
          return;
        }
        if (sent === 'passed' && lacked) {
          // not wanted: the hub does not hold its record as lacking it, which cannot be told from a hub that lost it
          this.#reread = true;
          this.#ctx.saved();
        }
      }
    } finally {
      release();
    }
  }

  /** A record leaves a hole when a list names it under another digest, or not at all; the hole closes once it has none. */
  #closeHoles(body: ListBody, prepared: Prepared | null): void {
    let named: Map<string, Hex64> | null = null;
    if (body.form === 'whole') named = new Map(body.entries.map((e) => [e.id, e.digest]));
    else if (prepared !== null) named = new Map(prepared.records.map((r) => [r.envelope.id, recordDigest(r.envelope, r.body)]));
    if (named === null) return;
    let closed = false;
    for (const [sha256, hole] of this.#holes) {
      for (const [id, digest] of hole.records) {
        if (named.get(id) === digest) continue;
        hole.records.delete(id);
        closed = true;
      }
      if (hole.records.size === 0) this.#holes.delete(sha256);
    }
    if (closed) this.#ctx.saved();
  }

  /**
   * Step (8): the finished list is the held one. A wait for a read stays only while a hole stands for this stamp. The
   * holes kept with it are this link's from now on, and are tried on it: a stream's list is answered with nothing wanted
   * while a file of its records is missing (its digest is of numbers alone), and a hole kept across a reconnect or a
   * restart would otherwise never be tried again.
   */
  #finish(epoch: number, stamp: string | null, body: ListBody): void {
    if (this.#sent?.epoch === epoch && this.#sent.body === body) this.#sent.finished = true;
    for (const hole of this.#holes.values()) hole.epoch = epoch;
    this.#held = stamp === null ? null : { stamp, body };
    this.#cache = null;
    this.#moves = 0;
    this.#vetoes = 0;
    const retry = this.#retry;
    // a held read's deadline stays, with its tries, while a hole stands for this stamp
    if (retry !== null && (retry.what === 'pass' || retry.of !== stamp || this.#holes.size === 0)) this.#retry = null;
    this.#ctx.saved();
  }
}

/** Records in batches of at most `STORE_RECORDS_MAX`, each call within `STORE_CALL_MAX_BYTES` (a record alone always is). */
function* batches(kind: string, link: number, list: number, records: StoreRecord[]): Generator<StoreRecord[]> {
  let batch: StoreRecord[] = [];
  for (const record of records) {
    const next = [...batch, record];
    if (batch.length > 0 && (next.length > STORE_RECORDS_MAX || !storeCallFits({ v: 1, link, list, kind, records: next }))) {
      yield batch;
      batch = [record];
    } else batch = next;
  }
  if (batch.length > 0) yield batch;
}
