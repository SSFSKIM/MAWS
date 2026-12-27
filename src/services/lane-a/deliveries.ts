// The delivery lane (P5 O9 M2, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, Interfaces §B and §H): a person's words
// to a terminal session go as the bridge's `deliver` op, which submits them in either turn state, answers `submitted`
// once it has taken the key (before the words enter), and reports their fate later on the stream (`delivered entered`
// or `refused`). Its de-duplication is a high-water mark per writer, so a key below one already taken is dropped: keys
// must reach the child in order, and none is ever reused. So, per session:
//
// - one `deliver` in flight, in the order the sends arrived, from every page; at most `capacity` sends held;
// - each send's seq is past every one allocated before it, in whichever session (RW6: main asks what became of a send by
//   its key alone, so no two sends of this Mac's share one), written to `<userData>/lane-a/deliveries.json` as the send is taken,
//   before its post, so a crash leaves a gap rather than a reuse;
// - a post that times out or loses its socket is retried under the same key; `duplicate` to a retry means the first copy
//   was taken, to a first copy that the bridge had the key already (refused, never a success); three failed posts make
//   the send `unconfirmed` and the lane moves on;
// - the fate is tracked by the key: `submitted` at the post's answer, then `entered` or `refused` from the state stream;
//   a send still `submitted` when that stream ends is `unconfirmed` once its fresh snapshot arrives, since the stream
//   that would have named its fate is gone. RW6: its code says `handed-over`, for the terminal has it and may enter it
//   yet; the lane doesn't count it, and keeps it until a fate or the close. A send no post of which was answered is that
//   no more once the stream names its key taken (`submitted`, or `duplicate` to a retry). Any other settled entry is
//   kept a while for the renderer;
// - while a taken send waits, the stream may say why (`delivered held`, sminos 1.70.2: `hold: "panel"`, a panel open in the
//   terminal holding the session's input, or `"stalled"`, waiting past the time a prompt takes; `null` once not); the
//   entry carries it until it settles or the stream is lost.
//   It is no fate, and a hold this app does not know is ignored;
// - a bridge lost for a while refuses only what waits: the send being posted keeps retrying on the same lane, so no later
//   key passes the bridge's mark first. The lane's final close (the session gone) posts nothing more.
//
// Across the move (board 940, docs/doperpowers/specs/2026-12-01-continued-session-design.md, §5): a bridge whose session
// moved to the background answers `deliver` refused with code `moved`, before it looks at its mark, and settles a send it
// had taken and not entered `refused` with code `moved` on its stream. Only two things prove a send did not enter: its
// first post answered `moved`, or its key named so on the stream; a `moved` answer to a retry after a lost post says
// only that the retry did not. So:
// - a `moved` refusal is not final at once: the send keeps its state, the lane posts nothing more to that bridge, and
//   every send it holds waits up to the move's window for the re-point (`awaitMove`). With none, a send that certainly
//   did not enter settles `refused` with code `moved` and the bridge's words, any other `unconfirmed`;
// - at the re-point the successor's lane `adopt`s the old one's unsettled sends as places, in arrival order, each under a
//   key reserved then from a counter seeded past the old session's, before it takes any send of its own. A place is
//   carried (sent again under its key: the old entry settles `refused`, `moved`, `resentAs` the new key, and its waiter
//   follows), held (its fate on the old bridge unknown: nothing behind it is posted), or released (it entered, was
//   refused otherwise, or is unconfirmed: its key is burned). The old lane posts nothing after the re-point;
// - the successor's lane is gated until its bridge is live: it takes sends, and posts none, until then.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DeliveryKey, LaneADelivery, LaneASendOutput } from '@shared/ipc/schema/lane-a';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';

export interface SeqStore {
  allocate(session: string): number; // the session's next seq, past every session's, written before it is returned
  last(session: string): number; // the session's last allocated seq, 0 for none (board 940)
  seed(session: string, past: number): void; // raises the session's last allocated seq to at least `past`, written before it returns (board 940)
}

// `deliveries.json`: `{version: 1, seq: {[engineSessionId]: last allocated}}`, 0600, written whole. A file that does not
// parse starts every session above the clock's milliseconds, which no seq counted from 1 reaches, so a lost count never
// reuses a key below a mark the bridge already holds.
export function fileSeqStore(file: string, warn: (line: string) => void = (line) => console.warn(`[lane-a] ${line}`)): SeqStore {
  let seq: Record<string, number> = {};
  let floor = 0;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown; seq?: unknown };
    if (parsed.version !== 1 || parsed.seq === null || typeof parsed.seq !== 'object') throw new Error('not version 1');
    seq = Object.fromEntries(Object.entries(parsed.seq as Record<string, unknown>).filter((e): e is [string, number] => Number.isSafeInteger(e[1])));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      warn(`${file} could not be read (${error instanceof Error ? error.message : String(error)}); sends count on from the clock`);
      floor = Date.now();
    }
  }
  const write = (session: string, value: number) => {
    const after = { ...seq, [session]: value };
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    atomicWriteFileSync(file, JSON.stringify({ version: 1, seq: after }));
    seq = after;
  };
  return {
    allocate(session) {
      const next = Math.max(Math.max(0, ...Object.values(seq)) + 1, floor);
      write(session, next);
      return next;
    },
    last: (session) => seq[session] ?? 0,
    seed(session, past) {
      if ((seq[session] ?? 0) < past) write(session, past);
    },
  };
}

export type PostResult = { kind: 'answer'; status: number; body: Record<string, unknown> | null } | { kind: 'lost'; why?: 'timeout' | 'gone' };

export interface LaneTiming {
  retryDelaysMs: readonly number[]; // before the second and third posts
  answerMs: number; // laneA.send answers by then with the state it has
  keepMs: number; // a settled entry stays this long
  capacity: number;
}

export const LANE_TIMING: LaneTiming = { retryDelaysMs: [1000, 3000], answerMs: 5000, keepMs: 60_000, capacity: 8 };

// `launch`: the one the send was admitted under, carried by every post of it; undefined for one taken while the lane was
// gated or carried to it, which takes the launch its first post goes under. `lost`: the state stream that would name its
// fate ended after its post went (or while it was out); `resnapped`: and the fresh snapshot has come since. Board 940:
// `posts`, how many posts of it went; `lostPost`, whether any was lost (a timeout, a closed socket, a 503 or 504), which
// makes a later `moved` answer say nothing of the first copy; `moved`, the proof it did not enter (its first post
// answered `moved`, or its key named so on the stream) with the bridge's words; `place`, on a successor's lane, the old
// send whose place it holds until that place is carried.
type Send = LaneADelivery & {
  text: string;
  launch: string | null | undefined;
  lost: 'no' | 'lost' | 'resnapped';
  posts: number;
  lostPost: boolean;
  moved: { words: string } | null;
  place: { lane: DeliveryLane; send: Send } | null;
  reply: Reply | null;
  expiry: NodeJS.Timeout | null;
};
// `laneA.send`'s answer: the send's state when it settles or at the bound, whichever is first. A carried send's reply
// follows it to the successor's lane.
type Reply = { send: Send; resolve(answer: LaneASendOutput): void; timer: NodeJS.Timeout };
// Settled: nothing posts it again. `entered` and `refused` are its fate; `unconfirmed` stops the posting without one, and
// a fate the stream names later still settles it.
const FINAL = new Set<LaneADelivery['state']>(['entered', 'refused', 'unconfirmed']);
const KNOWN = new Set<LaneADelivery['state']>(['entered', 'refused']);
const UNCONFIRMED = 'unconfirmed'; // RW6: sminos's code for a failure after which the act may have run all the same (1.146.0)
const LOST_REASON = 'the bridge’s stream was lost before it said whether this entered';
const CLOSED_REASON = 'the session left the terminal before its bridge said whether this entered';
const MOVED_WORDS = 'the session moved to the background (← in the terminal)'; // the bridge's own, when it gave none
export const MOVED_UNKNOWN_REASON = 'the session moved before its old bridge said whether this entered';
const sameKey = (a: DeliveryKey, b: { writer?: unknown; seq?: unknown }) => a.writer === b.writer && a.seq === b.seq;

/** A send as the session's state says it. */
const entryOf = ({ key, at, state, uuid, reason, hold, code, resentAs }: Send): LaneADelivery => ({ key, at, state, ...(uuid !== undefined && { uuid }), ...(reason !== undefined && { reason }), ...(hold !== undefined && { hold }), ...(code !== undefined && { code }), ...(resentAs !== undefined && { resentAs }) });

function answerOf(send: Send): LaneASendOutput {
  return {
    key: send.key,
    state: send.state,
    ...(send.uuid !== undefined && { uuid: send.uuid }),
    ...(send.reason !== undefined && { reason: send.reason }),
    ...(send.code !== undefined && { code: send.code }),
  };
}

function answer(reply: Reply): void {
  clearTimeout(reply.timer);
  reply.send.reply = null;
  reply.resolve(answerOf(reply.send));
}

export class DeliveryLane {
  private readonly sends: Send[] = []; // in arrival order; the settled ones until they expire
  private posting = false;
  private settling = false; // board 940: a `settlePlaces` pass is running
  private head: Send | null = null; // the send being posted
  private closed = false;
  private down = false; // the state stream ended, and its fresh snapshot has not come yet
  // Board 940: the bridge said moved and no re-point has come yet (its window's timer); the lane posts nothing meanwhile
  private awaiting: NodeJS.Timeout | null = null;
  private awaitStart: number | null = null; // when that wait began
  private handedOff = false; // the successor's lane took this one's places: nothing more is posted here
  private inFlight: Send | null = null; // the send whose post is out, until it answers
  private fatesLost: string | null = null; // the stream that would name a held send's fate is gone, and why (`fatesGone`)
  // the bridge went with its process before it said moved: what was never posted waits, unposted, for a re-point
  // (`keepUnposted`): the window's timer and the words a refusal then gives
  private unposted: { timer: NodeJS.Timeout; reason: string } | null = null;
  private successor: DeliveryLane | null = null; // told each time a send whose place it holds changes
  private gated: boolean; // a successor's lane, before its bridge is live: it takes sends and posts none

  constructor(
    private readonly options: {
      writer: string;
      session: string;
      seqs: SeqStore;
      launch(): string | null; // the session's launch now: a send is admitted under it
      post(body: Record<string, unknown>, launch: string | null): Promise<PostResult>; // a `deliver` command's answer, or lost (a timeout, a closed socket)
      changed(): void;
      timing: LaneTiming;
      moveWindowMs?: number; // board 940: how long a `moved` refusal waits for the re-point (the driver's MOVE_WINDOW_MS)
      gated?: boolean; // board 940: a successor's lane, which posts nothing until `openGate`
      settled?(delivery: LaneADelivery): void; // RW6: each send's end as it is said, a later word on it too
    },
  ) {
    this.gated = options.gated === true;
  }

  send(text: string): Promise<LaneASendOutput> {
    const { timing } = this.options;
    if (this.closed) return Promise.resolve({ key: null, state: 'refused', reason: 'the session’s bridge went away', code: 'no-bridge' });
    if (this.sends.filter((s) => !FINAL.has(s.state)).length >= timing.capacity) {
      return Promise.resolve({ key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' });
    }
    let seq: number;
    try {
      seq = this.options.seqs.allocate(this.options.session);
    } catch (error) {
      return Promise.resolve({ key: null, state: 'refused', reason: `the send could not be numbered: ${error instanceof Error ? error.message : String(error)}`, code: 'failed' });
    }
    const send = this.fresh({ writer: this.options.writer, seq }, new Date().toISOString(), text, this.gated ? undefined : this.options.launch());
    this.sends.push(send);
    this.options.changed();
    const answered = new Promise<LaneASendOutput>((resolve) => {
      const reply: Reply = { send, resolve, timer: setTimeout(() => answer(reply), timing.answerMs) };
      reply.timer.unref();
      send.reply = reply;
    });
    void this.pump();
    return answered;
  }

  // A `delivered` from the state stream: the send's fate, while its entry is kept, whatever the posting did (an
  // `unconfirmed` send gets the fate the stream names later). Board 940: a key named `refused` with code `moved` certainly
  // did not enter; an unsettled send keeps its state and waits for the re-point.
  fate(key: { writer?: unknown; seq?: unknown }, outcome: string, uuid?: string, reason?: string, code?: string): void {
    const send = this.sends.find((s) => sameKey(s.key, key));
    if (!send || KNOWN.has(send.state)) return;
    if (outcome === 'submitted' || (outcome === 'duplicate' && send.lostPost)) return this.taken(send);
    if (outcome === 'refused' && code === 'moved' && !FINAL.has(send.state)) {
      send.moved = { words: reason ?? MOVED_WORDS };
      this.awaitMove();
      this.successor?.wake();
      return;
    }
    if (outcome === 'entered') this.settle(send, 'entered', { ...(uuid !== undefined && { uuid }) });
    else if (outcome === 'refused' && code === UNCONFIRMED) {
      if (!FINAL.has(send.state)) this.settle(send, 'unconfirmed', { reason: reason ?? LOST_REASON });
    }
    else if (outcome === 'refused') this.settle(send, 'refused', { reason: reason ?? 'the session refused it', ...(code !== undefined && { code }) });
  }

  // RW6: the stream says the bridge took the key, of a send whose post's answer has not come or never will.
  private taken(send: Send): void {
    if (send.state === 'submitted' || send.code === 'handed-over' || send.moved !== null) return;
    send.state = 'submitted';
    delete send.reason;
    if (send.expiry) clearTimeout(send.expiry);
    send.expiry = null;
    this.options.changed();
  }

  /** Board 940: since when the lane has waited for a re-point (a bridge said moved, by any connection); null while not. */
  get awaitingSince(): number | null {
    return this.awaitStart;
  }

  /** Board 940: a successor's lane whose bridge has not yet passed the check that opens it. */
  get isGated(): boolean {
    return this.gated;
  }

  /** Whether a send of this lane has not settled (board 940: the drain is closed once none has). */
  get unsettled(): boolean {
    return this.sends.some((s) => !FINAL.has(s.state));
  }

  // Board 940: the bridge said its session moved. Nothing more is posted to it; every send waits up to the window for the
  // re-point, then settles as what MAWS knows of it says.
  awaitMove(): void {
    if (this.awaiting !== null || this.handedOff || this.closed) return;
    this.awaitStart = Date.now();
    this.awaiting = setTimeout(() => {
      this.awaiting = null;
      this.awaitStart = null;
      for (const s of this.sends) {
        if (FINAL.has(s.state) || this.conditionOf(s) === 'held') continue;
        this.settle(s, 'refused', { reason: s.moved?.words ?? MOVED_WORDS, code: 'moved' });
      }
      this.releaseHeld(MOVED_UNKNOWN_REASON);
      void this.pump();
    }, this.options.moveWindowMs ?? 10_000);
    this.awaiting.unref();
  }

  // Board 940, at the re-point: this lane takes the old one's unsettled sends as places, in arrival order, each under a
  // key reserved now past the old session's last, before it takes any send of its own. The old lane posts nothing more.
  adopt(old: DeliveryLane): void {
    const { seqs, writer, session } = this.options;
    if (old.awaiting) clearTimeout(old.awaiting);
    old.awaiting = null;
    old.awaitStart = null;
    if (old.unposted !== null) clearTimeout(old.unposted.timer);
    old.unposted = null;
    old.handedOff = true;
    old.successor = this;
    seqs.seed(session, seqs.last(old.options.session));
    for (const send of old.sends.filter((s) => !FINAL.has(s.state))) {
      const place = this.fresh({ writer, seq: seqs.allocate(session) }, send.at, send.text, undefined);
      place.place = { lane: old, send };
      this.sends.push(place);
    }
    this.options.changed();
    this.settlePlaces();
  }

  // Board 940: the successor's bridge is live; what waits is posted.
  openGate(): void {
    if (!this.gated) return;
    this.gated = false;
    void this.pump();
  }

  // A place's condition, or what is known of a send for one: carried, held or released.
  private conditionOf(send: Send): 'carried' | 'held' | 'released' {
    if (FINAL.has(send.state)) return 'released';
    if (send.moved !== null || send.posts === 0) return 'carried';
    return 'held';
  }

  // Board 940: a send whose place this lane holds changed.
  private wake(): void {
    this.settlePlaces();
    void this.pump();
  }

  // Board 940: each place whose condition is known is settled now, gated or not, in arrival order up to one still held
  // (as `next` passes them): a carried send's old entry reads refused, `moved`, `resentAs` its new key from the moment
  // its fate is known, not only once the successor's bridge is live. Nothing is posted here.
  private settlePlaces(): void {
    if (this.closed || this.settling) return; // a settlement wakes this lane again (`settle`): the running pass covers it
    this.settling = true;
    try {
      for (const s of [...this.sends]) {
        if (s.place === null) continue;
        if (!this.resolvePlace(s) && this.sends.includes(s)) return; // held: those behind it wait for its fate
      }
    } finally {
      this.settling = false;
    }
  }

  // Board 940, at the move's window's end: a send whose fate on this (old) bridge is still unknown is unconfirmed.
  releaseHeld(reason: string): void {
    for (const s of this.sends) if (!FINAL.has(s.state) && this.conditionOf(s) === 'held') this.settle(s, 'unconfirmed', { reason });
  }

  // Board 940, inside the window: the old stream, which would have named a held send's fate, is gone (the drain ended,
  // or none was left at the re-point; `/background` ends it at once). A held send is unconfirmed now, but one whose first
  // post is still out: that post's answer can still prove it never entered (`moved`), which carries it, and any other
  // answer settles it then. A post out after a lost one proves nothing, whatever it is answered (the panel's scalpel-3#3).
  fatesGone(reason: string): void {
    this.fatesLost = reason;
    for (const s of this.sends) if (!FINAL.has(s.state) && this.conditionOf(s) === 'held' && !(s === this.inFlight && !s.lostPost)) this.settle(s, 'unconfirmed', { reason });
  }

  // Board 940: the bridge went with its process and said nothing of a move, as `/background` ends the terminal's process
  // and its bridge before the bridge's heartbeat would say it (the panel's scalpel-3#1). A send never posted is carried
  // should a re-point follow, so for the move's window it is kept, unposted, and nothing behind it goes; with no re-point
  // by then, a bridge answering again first, or the session dropped, it is refused as `dropQueued` refuses. Nothing kept,
  // nothing waits.
  keepUnposted(reason: string): void {
    if (this.closed || this.handedOff || this.unposted !== null) return;
    if (!this.sends.some((s) => s.state === 'queued' && s !== this.head && s.place === null)) return;
    const timer = setTimeout(() => this.refuseUnposted(), this.options.moveWindowMs ?? 10_000);
    timer.unref();
    this.unposted = { timer, reason };
  }

  /** Board 940: why the sends `keepUnposted` kept wait, while they do; the driver shows the lane until they settle. */
  get keptUnposted(): string | null {
    return this.unposted?.reason ?? null;
  }

  // Board 940: no re-point is coming for the sends `keepUnposted` kept (the window ended, a bridge answers, the session is
  // dropped): they are refused, told while the lane is still shown, and then that it no longer is.
  refuseUnposted(): void {
    if (this.unposted === null) return;
    clearTimeout(this.unposted.timer);
    if (!this.handedOff && !this.closed) this.dropQueued(this.unposted.reason);
    this.unposted = null;
    this.options.changed();
    void this.pump();
  }

  // Board 940, at the move's window's end with the successor's bridge not live: what waits is refused, a place the old
  // bridge certainly did not take carried first, so its old entry follows the refusal.
  refuseWaiting(reason: string): void {
    for (const s of [...this.sends]) {
      if (s.place !== null && !this.resolvePlace(s)) continue;
      if (s.state === 'queued' && s !== this.head) this.settle(s, 'refused', { reason, code: 'no-bridge' });
    }
  }

  // A `delivered held` from the state stream, no fate: why an open send waits (`panel`, `stalled`), or that it no longer
  // does (null).
  hold(key: { writer?: unknown; seq?: unknown }, hold: 'panel' | 'stalled' | null): void {
    const send = this.sends.find((s) => sameKey(s.key, key));
    if (!send || FINAL.has(send.state) || (send.hold ?? null) === hold) return;
    if (hold === null) delete send.hold;
    else send.hold = hold;
    this.options.changed();
  }

  // The state stream ended: a submitted send, and the one whose post is out, may have had their fate on it.
  streamLost(): void {
    this.down = true;
    let held = false;
    for (const s of this.sends) {
      if (s.state === 'submitted' || s === this.head) s.lost = 'lost';
      if (s.hold !== undefined) {
        delete s.hold; // the stream that would say it ended is gone
        held = true;
      }
    }
    if (held) this.options.changed();
  }

  // Its fresh snapshot came: a submitted send whose fate went with the lost stream is unconfirmed; the one whose post is
  // still out is, once its post answers.
  snapshotArrived(): void {
    this.down = false;
    for (const s of this.sends) {
      if (s.lost !== 'lost') continue;
      // board 940: a key the stream named refused as the move keeps that proof across the resync
      if (s.state === 'submitted' && s.moved === null) this.settle(s, 'unconfirmed', { reason: LOST_REASON, code: 'handed-over' });
      else if (s.state === 'queued') s.lost = 'resnapped';
    }
  }

  entries(): LaneADelivery[] {
    return this.sends
      .filter((s) => s.place === null) // a place not yet carried is the old lane's entry still
      .map(entryOf);
  }

  // The bridge went away: what is waiting behind the send being posted is refused. The lane stays, so a send still
  // retrying keeps its place ahead of any later key.
  dropQueued(reason: string): void {
    for (const s of this.sends) if (s.state === 'queued' && s !== this.head && s.place === null) this.settle(s, 'refused', { reason, code: 'no-bridge' });
  }

  // The session is gone: nothing more is taken or posted. The send being posted, and any the bridge took whose fate the
  // closed stream would have named, are unconfirmed: whether they entered, nothing can say now.
  close(reason: string): void {
    this.closed = true;
    if (this.awaiting) clearTimeout(this.awaiting);
    this.awaiting = null;
    this.awaitStart = null;
    if (this.unposted !== null) clearTimeout(this.unposted.timer);
    this.unposted = null;
    for (const s of [...this.sends]) if (s.place !== null) this.burn(s); // the old lane settles its own sends
    this.dropQueued(reason);
    for (const s of this.sends) {
      if (s.code === 'handed-over') this.settle(s, 'unconfirmed', { reason: CLOSED_REASON }); // the terminal has nothing now
      if (FINAL.has(s.state)) continue;
      if (s.moved !== null) this.settle(s, 'refused', { reason: s.moved.words, code: 'moved' }); // it certainly did not enter
      else if (s === this.head || s.state === 'submitted') this.settle(s, 'unconfirmed', { reason: CLOSED_REASON });
    }
  }

  private async pump(): Promise<void> {
    if (this.posting) return;
    this.posting = true;
    try {
      for (let send = this.next(); send; send = this.next()) {
        this.head = send;
        await this.deliver(send);
        this.head = null;
      }
    } finally {
      this.posting = false;
    }
  }

  // The next send to post, in arrival order; none while the lane may not post. Board 940: a place is passed only once its
  // condition is known: a held one stops the lane, a released one is burned, a carried one becomes a send under its key.
  private next(): Send | undefined {
    if (this.closed || this.gated || this.handedOff || this.awaiting !== null || this.unposted !== null) return undefined;
    for (const s of [...this.sends]) {
      if (s.place !== null && !this.resolvePlace(s)) {
        if (this.sends.includes(s)) return undefined; // held: nothing behind it goes
        continue; // released: burned
      }
      if (s.state === 'queued') return s;
    }
    return undefined;
  }

  // Whether the place is now a send of this lane: carried, its old entry settles refused, `moved`, `resentAs` its key, and
  // its waiter follows it. A released place is burned (taken out); a held one stays.
  private resolvePlace(s: Send): boolean {
    const place = s.place!;
    const condition = place.lane.conditionOf(place.send);
    if (condition === 'held') return false;
    if (condition === 'released') {
      this.burn(s);
      return false;
    }
    const old = place.send;
    s.place = null;
    const reply = old.reply;
    old.reply = null;
    if (reply !== null) {
      reply.send = s;
      s.reply = reply;
    }
    place.lane.settle(old, 'refused', { reason: old.moved?.words ?? MOVED_WORDS, code: 'moved', resentAs: s.key });
    this.options.changed();
    return true;
  }

  private burn(s: Send): void {
    const at = this.sends.indexOf(s);
    if (at >= 0) this.sends.splice(at, 1);
  }

  private fresh(key: DeliveryKey, at: string, text: string, launch: string | null | undefined): Send {
    return { key, at, state: 'queued', text, launch, lost: 'no', posts: 0, lostPost: false, moved: null, place: null, reply: null, expiry: null };
  }

  // Board 940: the bridge said moved, or the successor took this lane's places: nothing more is posted.
  private parked(): boolean {
    return this.handedOff || this.awaiting !== null;
  }

  private async deliver(send: Send): Promise<void> {
    await this.posts(send);
    if (this.fatesLost !== null) this.fatesGone(this.fatesLost); // board 940: its post answered with no stream to name its fate
  }

  private async posts(send: Send): Promise<void> {
    const { retryDelaysMs } = this.options.timing;
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt - 1]));
      if (send.state !== 'queued' || this.closed) return; // its fate, or that it was taken, came on the stream meanwhile, or the lane closed (settling it)
      if (this.parked()) return; // board 940: nothing more goes to a bridge that said moved
      if (this.down) send.lost = 'lost'; // posted with no stream to name its fate
      if (send.launch === undefined) send.launch = this.options.launch(); // taken while gated, or carried: its first post's
      send.posts += 1;
      this.inFlight = send;
      let posted: PostResult;
      try {
        posted = await this.options.post({ op: 'deliver', key: send.key, text: send.text }, send.launch);
      } finally {
        this.inFlight = null;
      }
      if (FINAL.has(send.state)) return; // the stream named its fate before the post answered
      if (posted.kind === 'lost' || posted.status === 504 || posted.status === 503) {
        send.lostPost = true;
        this.successor?.wake(); // it may have been taken: held, not carried
        if (this.parked()) return; // held: only its key's fate, or the drain's or the window's end, settles it now
        continue; // the same key again
      }
      const body = posted.body ?? {};
      const result = (body.result ?? {}) as Record<string, unknown>;
      if (send.lostPost && this.parked()) {
        // Board 940: a retry answered after the move. An earlier copy may have entered, so no answer to a later one settles
        // the send (a refusal says only that this copy did not enter); its key's fate on the stream, or the drain's or the
        // window's end, does. A copy taken is submitted, still held.
        if (posted.status === 200 && body.ok === true && send.state === 'queued') {
          send.state = 'submitted';
          this.options.changed();
        }
        this.successor?.wake();
        return;
      }
      if (body.ok === false && body.code === 'moved') {
        // Board 940: refused before the bridge's mark is read, so this post did not enter; only a send no earlier post of
        // which was lost is proved not to have entered at all. It keeps its state and waits for the re-point.
        if (!send.lostPost) send.moved = { words: typeof body.error === 'string' ? body.error : MOVED_WORDS };
        this.awaitMove();
        this.successor?.wake();
        return;
      }
      if (posted.status === 200 && body.ok === true) {
        if (result.duplicate === true && attempt === 0) this.settle(send, 'refused', { reason: 'the terminal took it for an older message' });
        else if (send.lost === 'resnapped' && send.moved === null) this.settle(send, 'unconfirmed', { reason: LOST_REASON, code: 'handed-over' }); // board 940: a keyed `moved` outranks the resync
        else if (send.state === 'queued') {
          send.state = 'submitted';
          this.options.changed();
          this.successor?.wake();
        }
        return;
      }
      const code = typeof body.code === 'string' ? body.code : undefined;
      if (send.lostPost && (send.state as Send['state']) === 'submitted') return; // RW6: the stream has said that the terminal has it: its fate settles it
      // a refusal says only that this copy did not enter; one before it, its answer lost, may have
      if (send.lostPost) return this.settle(send, 'unconfirmed', { reason: 'the bridge did not answer its first post' });
      if (code === UNCONFIRMED) return this.settle(send, 'unconfirmed', { reason: typeof body.error === 'string' ? body.error : LOST_REASON });
      this.settle(send, 'refused', { reason: typeof body.error === 'string' ? body.error : `the bridge answered ${posted.status}`, ...(code !== undefined && { code }) });
      return;
    }
    if (send.state === 'queued' && !this.parked()) this.settle(send, 'unconfirmed', { reason: 'the bridge did not answer its post' });
  }

  private settle(send: Send, state: 'entered' | 'refused' | 'unconfirmed', extra: { uuid?: string; reason?: string; code?: string; resentAs?: DeliveryKey }): void {
    send.state = state;
    delete send.hold; // a settled send waits on nothing
    if (state === 'entered') delete send.reason; // an unconfirmed send's doubt, answered
    delete send.code;
    if (extra.uuid !== undefined) send.uuid = extra.uuid;
    if (extra.reason !== undefined) send.reason = extra.reason;
    if (extra.code !== undefined) send.code = extra.code;
    if (extra.resentAs !== undefined) send.resentAs = extra.resentAs;
    if (send.reply !== null) answer(send.reply);
    this.options.settled?.(entryOf(send));
    this.options.changed();
    this.successor?.wake();
    if (send.expiry) clearTimeout(send.expiry); // kept a while from its latest settlement
    if (send.code === 'handed-over') return; // it may enter yet, and the window has no other word of it
    send.expiry = setTimeout(() => {
      const at = this.sends.indexOf(send);
      if (at >= 0) this.sends.splice(at, 1);
      this.options.changed();
    }, this.options.timing.keepMs);
    send.expiry.unref();
  }
}

/** RW6: how long a send's end is kept past its entry in the session's state, as long as an operation's ledger answers for it. */
const FATE_KEPT_MS = 24 * 3600_000;
const FATES_KEPT = 5000;

/**
 * RW6: what became of this driver's sends, by their keys, after their entries left the state: what main asks for a message
 * it sent (`laneA.fate`). Never its words. In memory: a daemon started since knows of none before it.
 */
export class DeliveryFates {
  private readonly ends = new Map<string, { delivery: LaneADelivery; at: number }>();

  keep(delivery: LaneADelivery): void {
    const key = `${delivery.key.writer}#${delivery.key.seq}`;
    this.ends.delete(key); // the last word goes last
    this.ends.set(key, { delivery, at: Date.now() });
    for (const [old, end] of this.ends) {
      if (this.ends.size <= FATES_KEPT && Date.now() - end.at < FATE_KEPT_MS) break;
      this.ends.delete(old);
    }
  }

  /** The send's own entry in `open`, the lanes' present ones, else its kept end; through each key it was sent again under. */
  of(key: DeliveryKey, open: readonly LaneADelivery[]): LaneADelivery | null {
    for (let at = key, hops = 0; hops < 50; hops += 1) {
      const found = open.find((d) => sameKey(d.key, at)) ?? this.ends.get(`${at.writer}#${at.seq}`)?.delivery;
      if (found === undefined) return null;
      if (found.resentAs === undefined) return found;
      at = found.resentAs;
    }
    return null;
  }
}
