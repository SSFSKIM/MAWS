// @ts-nocheck
// What a sealed channel sends next (RW7, contract X6; docs/doperpowers/specs/2026-12-27-rw7-report.md). A channel is one
// connection, so whatever is handed to it is ahead of everything after: one large answer handed over whole holds the
// next keystroke for as long as the slowest link on the way takes to carry it, and no priority given later passes it. So
// the bytes wait here, in flows, and go to the connection only as fast as the other end says it took them.
//
// Classes. `live` (text, terminal bytes, the opening of what is on screen) goes before `bulk` (history, diffs, uploads,
// forwarded bytes), and bulk has its part after every LIVE_PARTS of live, so neither stops. Within a class the flows take
// turns, each of about one part. What is small and no stream's (a control, an act, a receipt) never comes here
// (sealed-channel.ts): it goes at once.
//
// Order. A flow is one action's or one stream's messages, and goes in its order whatever their classes. Between two flows
// there is no order.
//
// The window. The other end says how many of these bytes it has taken, and when by its own clock (`took`). What is out
// and not yet taken is bounded by a window that is set by the delay it adds: a part's time on the way (the other end's
// clock at its taking less this one's at its going: only the difference between two of them means anything), against the
// shortest lately. Up to TARGET_MS over that, what the window holds is moving; past it, it is standing in a queue that
// the next keystroke would have to wait out, wherever on the way that queue is: this socket, the kernel's, the hub, the
// reader. So the window follows any route's speed with nothing to configure, an end that stops reading stops being sent
// to, and what fills the way back, which only delays the word of it, takes nothing from this way. And what the window
// lets go is spread over the time it takes to cross (PACE), not handed over in one burst that would itself be the queue.

export type SendClass = 'live' | 'bulk';

/** How much longer than the route's own time a part sent within the window may take. */
export const TARGET_MS = 15;
/** The window's bounds; it starts at WINDOW_START. */
export const WINDOW_MIN = 16 * 1024;
export const WINDOW_START = 96 * 1024;
export const WINDOW_MAX = 4 * 1024 * 1024;
/** How much faster than the window crosses its parts go, so that the window, and not the pace, is what holds them. */
const PACE = 1.25;
/** A part's bounds: a sixteenth of the window between them. A message no longer than the least is never cut. */
export const PART_MIN = 8 * 1024;
export const PART_MAX = 128 * 1024;
/** The messages of one class part sent at once, at most: the other end holds what has come of each. */
export const BEGUN_MAX = 8;
/** Past the window and a part over it, what live may still send: a keystroke's echo doesn't wait for bulk's bytes to be taken. */
const LIVE_BEYOND = 16 * 1024;
/** Bulk that waits gets its turn after this many parts' bytes of live. */
const LIVE_PARTS = 4;
/** The shortest time is kept for this long to twice this long: a route may change under a connection. */
const SHORTEST_MS = 10_000;

/** The end that reads says at once that it took this much or more; less, after TAKEN_MS. */
export const TAKEN_AT_ONCE = PART_MIN;
export const TAKEN_MS = 100;

/** One frame to send: a whole message, or the part of one from `at`. */
export type Piece = { id: number; flow: string; bytes: Uint8Array; at: number; total: number };

type Message = { bytes: Uint8Array; id: number; at: number; as: SendClass; done(): void; gone(): void };
type Flow = { name: string; queue: Message[] };
/** The flows of a class that wait, in turn order, and how many have a message part sent. */
type Turns = { flows: Flow[]; begun: number };

const G = globalThis as any;
const dbg: ((l: unknown[]) => void) | null = (() => { const f = G.process?.env?.RW7_STAMPS; if (!f) return null; const fs = G.process.getBuiltinModule('node:fs'); let lines: string[] = []; const t = setInterval(() => { if (lines.length) { fs.appendFile(`${f}.win.${G.process.pid}`, lines.splice(0).join('\n') + '\n', () => {}); } }, 500); (t as any).unref?.(); return (l) => void lines.push(JSON.stringify(l)); })();
let ids = 0;
export const rwStamp = dbg === null ? null : (...l: unknown[]): void => dbg(l);
export class SendScheduler {
  readonly #id = ids++;
  readonly #out: (piece: Piece) => number;
  readonly #now: () => number;
  readonly #later: (run: () => void, ms: number) => void;
  readonly #flows = new Map<string, Flow>();
  readonly #turns: Record<SendClass, Turns> = { live: { flows: [], begun: 0 }, bulk: { flows: [], begun: 0 } };
  /** The bytes of live that went since bulk had a turn. */
  #liveBytes = 0;
  #held = 0;
  #nextId = 0;
  #ended = false;
  // The window, in the bytes of sealed frames.
  #sent = 0;
  #taken = 0;
  #window = WINDOW_START;
  #starting = true;
  /** The frames out: where each ends, when it went, and whether its time says something (the other end answers a small one late). */
  readonly #going: Array<{ end: number; at: number; timed: boolean }> = [];
  /** A round: until the bytes out when it began are taken. What the window may be by its quickest part, and whether it held anything back. */
  #round = { end: 0, way: Infinity, fits: 0, limited: false };
  /** The shortest time on the way. */
  #shortest = { from: -Infinity, now: Infinity, before: Infinity };
  /** For one round, less than the window goes, so that the route's own time shows. */
  #draining = false;
  #movedAt = 0;
  /** The pace, in bytes a millisecond, and what may go now: none at first, until a part's time is known. */
  #pace = Infinity;
  #due = { bytes: 0, at: 0, waiting: false };

  /** `out` seals and sends one frame, and answers its size. */
  constructor(out: (piece: Piece) => number, now: () => number = () => performance.now(), later: (run: () => void, ms: number) => void = (run, ms) => void setTimeout(run, ms)) {
    this.#out = out;
    this.#now = now;
    this.#later = later;
  }

  /** The bytes that wait here. */
  get held(): number {
    return this.#held;
  }

  /** How long the other end has taken nothing of what is out; 0 while nothing is. */
  get stalledMs(): number {
    return this.#sent === this.#taken ? 0 : this.#now() - this.#movedAt;
  }

  /** Whether something of `flow` still waits, so that the flow's next message goes behind it. */
  waits(flow: string): boolean {
    return this.#flows.has(flow);
  }

  /** Queues a message behind its flow's; resolves once all of it went, and rejects when it never will. */
  push(bytes: Uint8Array, name: string, as: SendClass): Promise<void> {
    if (this.#ended) return Promise.reject(new Error('ended'));
    return new Promise((done, fail) => {
      const message: Message = { bytes, id: this.#nextId++, at: 0, as, done, gone: () => fail(new Error('ended')) };
      this.#held += bytes.length;
      const flow = this.#flows.get(name);
      if (flow !== undefined) flow.queue.push(message);
      else {
        const made = { name, queue: [message] };
        this.#flows.set(name, made);
        this.#turns[as].flows.push(made);
      }
      this.#pump();
    });
  }

  /** What waits is dropped, and nothing more goes. */
  end(): void {
    this.#ended = true;
    const flows = [...this.#flows.values()];
    this.#flows.clear();
    this.#turns.live.flows.length = this.#turns.bulk.flows.length = 0;
    this.#held = 0;
    for (const flow of flows) for (const message of flow.queue) message.gone();
  }

  /** The other end has taken `total` bytes since the channel began, the last of them at `at` of its clock. */
  took(total: number, at: number): void {
    if (total <= this.#taken || total > this.#sent) return;
    const now = this.#now();
    const taken = total - this.#taken;
    this.#taken = total;
    this.#movedAt = now;
    let went: number | null = null;
    while (this.#going.length > 0 && this.#going[0].end <= total) {
      const part = this.#going.shift()!;
      if (part.timed) went = part.at;
    }
    if (went !== null) this.#measured(at - went, now - went, taken);
    if (total >= this.#round.end) this.#next(now);
    this.#pump();
  }

  /** A part's time on the way, and until the word of it came. */
  #measured(way: number, there: number, taken: number): void {
    this.#shortest.now = Math.min(this.#shortest.now, way);
    const late = way - Math.min(this.#shortest.now, this.#shortest.before);
    const route = Math.max(1, there - late);
    const fits = (this.#window * (route + TARGET_MS)) / (route + late);
    this.#pace = (PACE * this.#window * (this.#starting ? 2 : 1)) / route;
    if (way < this.#round.way) [this.#round.way, this.#round.fits] = [way, fits];
    if (!this.#starting || this.#draining) return;
    // it doubles each round until the delay shows
    if (late > TARGET_MS) {
      this.#starting = false;
      this.#set(fits);
      this.#round = { end: this.#sent, way: Infinity, fits: 0, limited: false };
    } else if (this.#round.limited) this.#set(this.#window + taken);
  }

  /** A round is over: the window follows the delay it added. */
  #next(now: number): void {
    const { way, fits, limited } = this.#round;
    dbg?.([Math.round(performance.timeOrigin + performance.now()), this.#id, Math.round(this.#window), Math.round(way - Math.min(this.#shortest.now, this.#shortest.before)), Math.round(fits), Math.round(this.#pace), limited, this.#starting, this.#draining, this.#held, this.#sent]);
    if (!this.#starting && !this.#draining && way !== Infinity && (fits < this.#window || limited)) this.#set(Math.min(fits, this.#window * 1.25));
    this.#draining = false;
    if (now - this.#shortest.from >= SHORTEST_MS) {
      this.#draining = this.#shortest.from !== -Infinity;
      this.#shortest = { from: now, now: Infinity, before: this.#shortest.now };
    }
    this.#round = { end: this.#sent, way: Infinity, fits: 0, limited: false };
  }

  #set(window: number): void {
    this.#window = Math.min(WINDOW_MAX, Math.max(WINDOW_MIN, window));
  }

  #pump(): void {
    const { live, bulk } = this.#turns;
    const now = this.#now();
    const due = this.#due;
    const part = Math.min(PART_MAX, Math.max(PART_MIN, Math.floor(this.#window / 16)));
    due.bytes = this.#pace === Infinity ? Infinity : Math.min(this.#pace * TARGET_MS, due.bytes + (now - due.at) * this.#pace);
    due.at = now;
    while (live.flows.length > 0 || bulk.flows.length > 0) {
      const next = bulk.flows.length > 0 && (live.flows.length === 0 || this.#liveBytes >= LIVE_PARTS * part) ? 'bulk' : 'live';
      const beyond = next === 'live' ? LIVE_BEYOND + part : 0;
      if (this.#sent - this.#taken >= (this.#draining ? this.#window / 4 : this.#window) + beyond) {
        this.#round.limited = true;
        return;
      }
      if (due.bytes <= -beyond) return this.#wake((1 - beyond - due.bytes) / this.#pace);
      const sent = this.#sent;
      this.#turn(next, part);
      due.bytes -= this.#sent - sent;
      this.#liveBytes = next === 'live' ? this.#liveBytes + this.#sent - sent : 0;
    }
  }

  /** What the pace holds back goes in `ms`. */
  #wake(ms: number): void {
    if (this.#due.waiting) return;
    this.#due.waiting = true;
    this.#later(() => {
      this.#due.waiting = false;
      this.#pump();
    }, Math.max(1, ms));
  }

  /** One flow's turn: about a part of its messages, while they are of this class; then it goes behind the others. */
  #turn(as: SendClass, part: number): void {
    const turns = this.#turns[as];
    const fits = ({ queue: [{ bytes, at }] }: Flow) => at > 0 || bytes.length <= part || turns.begun < BEGUN_MAX;
    const [flow] = turns.flows.splice(turns.flows.findIndex(fits), 1); // one always does: what is begun is of a flow here
    for (let left = part; flow.queue[0]?.as === as && (left === part || flow.queue[0].bytes.length <= left); ) left -= this.#piece(flow, turns, left);
    if (flow.queue.length === 0) this.#flows.delete(flow.name);
    else this.#turns[flow.queue[0].as].flows.push(flow);
  }

  /** The next frame of the flow's first message, of at most `most` bytes. */
  #piece(flow: Flow, turns: Turns, most: number): number {
    const message = flow.queue[0];
    const at = message.at;
    const bytes = message.bytes.subarray(at, at + most);
    message.at += bytes.length;
    this.#held -= bytes.length;
    if (this.#sent === this.#taken) this.#movedAt = this.#now();
    this.#sent += this.#out({ id: message.id, flow: flow.name, bytes, at, total: message.bytes.length });
    this.#going.push({ end: this.#sent, at: this.#now(), timed: bytes.length >= TAKEN_AT_ONCE });
    const whole = message.at === message.bytes.length;
    if (at === 0 && !whole) turns.begun++;
    if (at > 0 && whole) turns.begun--;
    if (whole) {
      flow.queue.shift();
      message.done();
    }
    return bytes.length;
  }
}
