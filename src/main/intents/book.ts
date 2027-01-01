// RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "An intention, and its attempts"; the record, its
// states and who shows what: 2026-12-27-rw6-intent-report.md): the one object that decides what a person's message is.
//
// - Each change of a record is one synchronous step here, so of two that exclude each other (Cancel and a copy going
//   out, two presses of one draft, Edit and Send again) the first wins and the second is told.
// - A record is written down before anything of its message leaves (./store.ts); one that nothing of can have left is on no
//   disk, so nothing goes out after a quit. The file never holds a word of what it says.
// - Each press is handed over once (`press`, and the window that holds it): a run of the window that comes late with an
//   earlier press, or with one already handed over, sends nothing.
// - What a way out says (./ways.ts) is believed only from the run it was made for: a run taken back, or superseded by
//   another press, changes nothing when its answer comes.
// - What is not known of an earlier attempt is not forgotten because a later one did not go (`doubt`).
// - A message a person has wait for its machine (2026-12-28-rw6-wait-report.md; ./waits.ts) goes by itself only from
//   `waits`, only the oldest of its conversation, and only once: whatever came back to the person (`asks`), or did not go,
//   has no point any more, without which nothing goes by itself. While its words are on this Mac's disk its record is too
//   (`wait`). That it no longer waits is on the disk before anyone is told so.
import { randomUUID } from 'node:crypto';
import type { ClientRef } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { Intent, IntentSend, IntentStands, Remaining } from '@shared/ipc/schema/intent';
import { awayWords, BACK_WORDS, CLEARED_WORDS, GRACE_MS, LATE_WORDS, MOVED_WORDS, NO_LONGER_WORDS, noAnswerWords, NOT_STARTED_WORDS, notSentWords, QUIT_WORDS, STANDING_WORDS, STOPPED_WORDS, UNKEPT_WORDS, unknownWords, UNREADABLE_WORDS, UNRECORDED_WORDS, WINDOW_GONE_WORDS, wordsAfterFiles } from '@shared/intent/words';
import { isAddress, machineOf } from '@shared/machine/address';
import { plainWaitedText, WAITS_MS, type Waited } from '@shared/sessions/waited';
import type { ActHandle, ActProgress, ActRequest } from '../machines/remote/acts';
import { SWAP_MS } from '../machines/remote/timing';
import type { Departures, Mark } from '../machines/departures';
import type { Fate } from './fates';
import { isPlain, type IntentStore, type KeptAttempt, type KeptIntent, type KeptOp, type KeptWait } from './store';
import { WAITED_SEND, type Point, type Waits } from './waits';

/** What an act of a record's is made with. */
export type ActHooks = Required<Pick<ActRequest, 'leaving' | 'noted' | 'open'>>;

/** One go of a message, as the way that carries it sees it. */
export interface Attempt {
  /** The person's press, which the grace and a following copy are counted from. */
  readonly pressedAt: number;
  /** The engine session it was pressed in; null where the press knew none. */
  readonly conversation: string | null;
  /** RW10 G2: the person said to start its session, which a person had stopped there. */
  readonly resume?: true | undefined;
  /** Whether it may still go: asked in the step in which something of it would leave. One that may not is ended by the asking. */
  open(): boolean;
  /** To another machine: the act's hooks, which write its operation down before a copy goes; and the act, which Cancel then takes back. */
  hooks(name: string): ActHooks;
  made(handle: ActHandle): void;
  /** On this Mac: writes the attempt down; false if the message was taken back meanwhile, else it goes in this very step. */
  out(attempt: KeptAttempt): Promise<boolean>;
}

/** Whether the machine can be reached now, and each change of that. */
export interface Reach {
  /** A channel is there. */
  channel(): boolean;
  /** The link reads up, as it does for 2 s after a loss: a view is shown as current, and files go on over the next channel. */
  up(): boolean;
  /** `lost` hears the end at once, before the wait to tell a swap from a loss; `slept`, a long sleep, which a channel can outlive. */
  onChange(listener: () => void, lost?: () => void, slept?: () => void): () => void;
  /** Whether the machine was never away for too long since then (RemoteLink.stoodSince). */
  stood?(pressedAt: number): boolean;
}

/** How messages reach one session, and how it is asked about them. */
export interface Way {
  /** The other machine's name; null: a session of this Mac's, which nothing is waited for to reach. */
  readonly machine: string | null;
  readonly reach: Reach | null;
  /** The conversation the session is in now, by its engine's id; null while not known. */
  conversation(): string | null;
  /** The name its machine states for it now; kept with the press for a message that is to wait (delivery 4). */
  named(): string | null;
  send(name: IntentSend, input: unknown, attempt: Attempt, client: ClientRef): Promise<{ result: CommandResult<CommandName>; fate: Fate }>;
  /** Another machine's: a message that waited, handed over as the one operation that checks all it was written under. */
  sendWaited?(waited: Waited, attempt: Pick<Attempt, 'hooks' | 'made'>): Promise<Fate>;
  rememberWaited?(conversation: string, display: string): void;
  /** What became of an operation of an earlier run, however long it takes; `asking`: whether its machine is being asked. */
  ask(op: KeptOp, asking: (is: boolean) => void): Promise<Fate>;
  /** What becomes of a message its terminal has, or may have: told until something is proved of it, or nobody is left to say (`over`). */
  follow(attempt: KeptAttempt, heard: (fate: Fate, over?: boolean) => void): () => void;
}

export interface BookDeps {
  store: IntentStore;
  way(to: string): Way;
  /** Where the words of a message that waits are kept, and what its machine says of its session; absent, none may wait. */
  waits?: Waits;
  /** RW9 F6: whether a chat's start goes by this message's record: it stays, on the disk too, however soon it is settled. */
  pinned?(id: string): boolean;
  changed(intent: Intent): void;
  gone(id: string): void;
  now(): number;
  log(line: string): void;
}

type Rec = {
  id: string;
  kind: Intent['kind'];
  to: string;
  machine: string | null;
  pressedAt: number;
  stands: IntentStands;
  asking: boolean;
  hold: Intent['hold'];
  why: string | null;
  code: string | null;
  press: number;
  hidden: boolean;
  after: boolean;
  /** Its files are in the session: what is left are the words, whatever its stored draft still holds. */
  less: boolean;
  /** Some of it goes up by itself first, over operations that outlast a short loss. */
  files: boolean;
  /** Caption without its files, in memory only. After a quit its draft supplies it instead. */
  remaining?: Remaining | null;
  doubt: boolean;
  text: string | null;
  doc: unknown;
  draft: string | null;
  stored: boolean;
  conversation: string | null;
  named: string | null;
  messageUuid: string | null;
  queueId: string | null;
  seen: boolean;
  request: string | null;
  appearance: string | null;
  lane: Intent['lane'];
  attempt: KeptAttempt | null;
  /** RW11 H3: its machine was removed: the record is this run's alone, for the words in it. */
  here?: true;
  /** `asks`, `not-sent`: it waited, and the person hasn't decided yet. */
  back: boolean;
  /** Where the conversation stood in the view it was pressed in. */
  point: Point | null;
  /** What its words are kept under; null: they are on no disk. */
  wait: Omit<KeptWait, 'back'> | null;
  /** What its words were kept under last: whose they are, whatever became of the file. */
  whose: string | null;
  /** The text that goes, of one with a `wait`; null while its words couldn't be read. */
  goes: string | null;
  waitable: boolean;
  /** How much of what was done with it is still being written: a wait that begins, or one that is over. */
  choosing: number;
  writing: Promise<unknown> | null;
  /** No sooner are its words asked for again. */
  readAt: number;
  reading: boolean;
  /** The window that has its words from Edit, until they are in its box: drawn nowhere meanwhile. */
  boxing: ClientRef | null;
  tries: number;
  nextAt: number;
  /** The window that holds this press while it is not handed over: it alone can send it, once. */
  holder: ClientRef | null;
  run: Run | null;
  /** During a loss, the latest the channel may return for this press. */
  backBy?: { at: number; inherited: boolean };
  /** Ends what follows its present stand: the grace's watch, a terminal's fate. */
  off: (() => void) | null;
};

/** One hand-over of a record to its way: over once it is taken back, or its answer is read. */
class Run {
  over = false;
  /** This Mac's: something of it went, so nothing takes it back. */
  left = false;
  handle: ActHandle | null = null;
  uploading = false;
  /** Takes it back; false once a copy may have gone. */
  take(): boolean {
    if (this.over || this.left) return false;
    if (this.handle !== null && !(this.handle.withdraw?.() ?? false)) return false;
    this.over = true;
    return true;
  }
}

const refusal = (message: string, code: string): CommandResult<CommandName> => ({ ok: false, error: ipcError('internal', message, { refusal: code }) });
/** A caller whose message was taken back: nothing went, and the record (or its absence) says the rest. */
const TAKEN_BACK = () => refusal('The message was taken back before it went', 'withdrawn');
/** `landed` records no window came to look for, at most. */
const LANDED_KEPT = 200;
/** Between tries of a message whose machine is there and couldn't decide. */
const TRY_AGAIN_MS = [0, 1_000, 5_000, 15_000, 60_000] as const;
const WRITE_AGAIN_MS = 5_000;
/** A `not-sent` one that waited, by its code. */
const WAITED = 'waited';
const FRESH = { back: false, point: null, wait: null, whose: null, goes: null, waitable: false, choosing: 0, writing: null, readAt: 0, reading: false, boxing: null, tries: 0, nextAt: 0, holder: null, run: null, off: null } as const;

/** What became of a person's word about a message: `unsaved`, it couldn't be written down, and all is as it was. */
export type Won = boolean | 'unsaved';
export type Begun = { id: string; joined: boolean; press: number; refused?: string };
export type BeginInput = Pick<Rec, 'id' | 'to' | 'pressedAt' | 'conversation' | 'draft' | 'stored' | 'after' | 'files' | 'text' | 'doc'> & { rows?: readonly string[] | null };
/** What a quit would lose: how many messages, and for how many sessions a window holds words kept nowhere else. */
export type Unkept = { messages: number; drafts: number };

/** A Stop's or an answer's own record, for the act that carries it. */
export interface ActRecord {
  hooks: ActHooks;
  ended(fate: Fate): void;
}

/** Whether the window is gone by now. */
export function hasEnded(client: ClientRef): boolean {
  let ended = false;
  client.onGone(() => void (ended = true))();
  return ended;
}

export class IntentBook {
  readonly #recs = new Map<string, Rec>();
  /** By window: the sessions it holds words for that are stored nowhere else. */
  readonly #unkept = new Map<string, Set<string>>();
  readonly #watched = new Set<string>();
  readonly #settles = new Set<() => void>();
  #stopped = false;
  /** What the book says now isn't on the disk: the last write failed. */
  #unsaved = false;
  #again: ReturnType<typeof setTimeout> | null = null;
  /** By session: what is followed while a message to it may wait, or does. */
  readonly #tended = new Map<string, { asked: boolean; off(): void }>();
  readonly #turning = new Map<string, boolean>();
  #clock: ReturnType<typeof setTimeout> | null = null;
  #keychain: 'checking' | 'usable' | 'unavailable' | null = null;
  #retryKeychain: ReturnType<typeof setTimeout> | null = null;
  #unlocks = 0;
  readonly #offers = new WeakMap<Rec, string>();

  constructor(private readonly deps: BookDeps) {
    const { waits } = deps;
    waits?.onChange(() => {
      this.#look();
      [...this.#tended.keys()].forEach((to) => this.#turn(to));
    });
    waits?.onLost((id) => this.#lostWords(id));
    waits?.onCleared(() => this.#othersNow());
  }

  /** Reads what the last run left, and asks about each message whose end it did not know. */
  async start(): Promise<void> {
    const left = (await this.deps.store.load()).map((kept): Rec => {
      const { back = false, ...wait } = 'wait' in kept ? kept.wait : { back: false };
      return { ...kept, press: 1, files: false, asking: false, hold: null, code: kept.stands === 'not-sent' && 'wait' in kept ? WAITED : null, text: null, doc: null, stored: kept.draft !== null, seen: false, ...FRESH, back, ...('until' in wait && { wait, whose: wait.binding }) };
    });
    for (const rec of left) this.#recs.set(rec.id, rec); // all of them, before the first end of one is written: a write is of the whole book
    const { waits } = this.deps;
    if (waits !== undefined && this.deps.store.partial === true) await this.#found(waits); // before any of them is asked about: its answer is of a whole record
    left.splice(0, left.length, ...this.#recs.values());
    for (const rec of left) {
      this.#say(rec);
      if (rec.stands === 'out') this.#ask(rec);
      else if (rec.stands === 'taken' || rec.stands === 'unknown') this.#follow(rec);
    }
    if (waits === undefined) return;
    if (this.deps.store.partial !== true) void waits.sweep(new Set(this.#recs.keys())).catch((error: Error) => this.deps.log(`words no message has any more could not be deleted: ${error.message}`));
    this.#look();
    for (const to of new Set(left.map((rec) => rec.to))) this.#tend(to);
  }

  /** Their records were lost, and the words are here: whether any of them left, nobody can say. */
  async #found(waits: Waits): Promise<void> {
    const held = await waits.held().catch(() => []);
    for (const { id, to, lane, at, ...under } of held) {
      const wait: KeptWait = { until: at + WAITS_MS, lane, ...under, point: null, back: false }; // it only ever asks
      const there = this.#recs.get(id);
      if (there !== undefined) {
        // what may have left is written twice: that it may have is known, and only what its words are kept under was lost
        if (there.wait === null) Object.assign(there, { wait, whose: under.binding });
        continue;
      }
      const { machine } = this.deps.way(to);
      const rec: Rec = {
        id, to, kind: 'message', machine, pressedAt: at, stands: 'unknown', asking: false, hold: null, why: unknownWords(machine), code: null, press: 1, hidden: false, after: false, less: false, files: false, doubt: true,
        text: null, doc: null, draft: null, stored: false, conversation: null, named: null, messageUuid: null, queueId: null, seen: false, request: null, appearance: null, lane: null, attempt: null,
        ...FRESH, wait, whose: under.binding,
      };
      this.#recs.set(id, rec);
    }
    if (held.length > 0) this.#saveSoon(true);
  }

  /** This process ends: nothing it is told from here (each link's close) is a message's fate. */
  stop(): void {
    this.#stopped = true;
    if (this.#retryKeychain !== null) clearTimeout(this.#retryKeychain);
    if (this.#clock !== null) clearTimeout(this.#clock);
    if (this.#again !== null) clearTimeout(this.#again);
    for (const { off } of this.#tended.values()) off();
    this.#tended.clear();
    for (const rec of this.#recs.values()) this.#unwatch(rec);
  }

  list(): Intent[] {
    return [...this.#recs.values()].filter((rec) => rec.boxing === null).map(shown);
  }

  // ---- The press ---------------------------------------------------------------------------------------------------------

  begin(input: BeginInput, client: ClientRef, firstBy = Infinity): Begun {
    const same = [...this.#recs.values()].find((rec) => rec.id === input.id || (rec.kind === 'message' && rec.to === input.to && input.draft !== null && rec.draft === input.draft));
    if (same?.boxing != null) this.#drop(same); // its words were the box's again, and are pressed again
    else if (same !== undefined && !same.hidden) return { id: same.id, joined: true, press: same.press };
    else if (same !== undefined) this.words(same.id, { draft: null }); // dismissed: what a person presses now is a message of its own
    const way = this.deps.way(input.to);
    const { machine } = way;
    const { rows = null, ...said } = input;
    const rec: Rec = {
      ...said, named: way.named(), kind: 'message', machine, stands: 'ready', asking: false, hold: null, why: null, code: null, press: 1, hidden: false, less: false, doubt: false,
      messageUuid: null, queueId: null, seen: false, request: null, appearance: null, lane: null, attempt: null, ...FRESH, point: this.deps.waits?.point(input.to, rows) ?? null,
    };
    this.#recs.set(rec.id, rec);
    this.#held(rec, client);
    this.#say(rec);
    this.#grace(rec, firstBy);
    return { id: rec.id, joined: false, press: rec.press, ...(rec.stands === 'not-sent' && rec.why !== null && { refused: rec.why }) };
  }

  /** `Send again`, in `conversation`: a new press of the record, this window's to send. `press` is the one its line shows: another window's may have come since. The same press again (a lost answer's) is told so. */
  again(id: string, press: number, pressedAt: number, conversation: string | null, client: ClientRef, rows: readonly string[] | null = null): { won: boolean; press: number } {
    const rec = this.#recs.get(id);
    if (rec === undefined || rec.press !== press || (rec.stands !== 'not-sent' && rec.stands !== 'unknown' && rec.stands !== 'asks') || rec.text === null || rec.hidden || rec.boxing !== null || rec.choosing) return { won: false, press: rec?.press ?? 0 };
    rec.doubt ||= rec.stands === 'unknown';
    delete rec.here; // its machine is one again: this press is kept as any is
    Object.assign(rec, { stands: 'ready', press: rec.press + 1, pressedAt, asking: false, why: null, code: null, attempt: null, run: null, conversation, named: this.deps.way(rec.to).named(), back: false, waitable: false, point: this.deps.waits?.point(rec.to, rows) ?? null } satisfies Partial<Rec>);
    this.#held(rec, client);
    this.#say(rec);
    this.#grace(rec);
    return { won: true, press: rec.press };
  }

  /** The record, if `client` holds this press of it and has not handed it over. */
  #pressed(id: string, press: number, client: ClientRef): Rec | null {
    const rec = this.#recs.get(id);
    return rec !== undefined && rec.press === press && rec.holder?.id === client.id && (rec.stands === 'ready' || rec.stands === 'out') ? rec : null;
  }

  /** Something of it goes into its terminal here before its text does: from now on it may have run. */
  async depart(id: string, press: number, client: ClientRef): Promise<boolean> {
    const rec = this.#pressed(id, press, client);
    if (rec === null) return false;
    const run = (rec.run ??= new Run());
    const { open, out } = this.#attempt(rec, run, this.deps.way(rec.to));
    return open() && out({ plain: true, name: 'laneA.media' });
  }

  async send(id: string, press: number, name: IntentSend, input: unknown, client: ClientRef, { remaining, resume }: { remaining?: Remaining | null | undefined; resume?: true | undefined } = {}): Promise<CommandResult<CommandName>> {
    const rec = this.#pressed(id, press, client);
    if (rec === null) return TAKEN_BACK();
    const way = this.deps.way(rec.to);
    if (name === 'laneA.media') {
      if (remaining === undefined || rec.less || way.reach === null) return TAKEN_BACK();
      rec.remaining = remaining;
    }
    rec.holder = null; // its end no longer hangs on the window, and no second hand-over finds it
    const run = (rec.run ??= new Run());
    const attempt = this.#attempt(rec, run, way);
    const ended = () => (rec.press !== press || rec.why === null ? TAKEN_BACK() : refusal(rec.why, rec.code ?? 'withdrawn'));
    if (!attempt.open()) return ended();
    run.uploading = name === 'laneA.media';
    let answer: Awaited<ReturnType<Way['send']>>;
    try {
      answer = await way.send(name, input, { ...attempt, resume }, client);
    } catch (error) {
      const why = (error as Error).message;
      this.deps.log(`${name} to ${rec.to} failed: ${why}`);
      const fate: Fate = run.left || run.handle !== null ? { is: 'unknown', why: unknownWords(rec.machine) } : { is: 'not-sent', why, code: null };
      answer = { result: refusal(why, 'failed'), fate };
    }
    if (run.over) return ended(); // taken back, or refused as it would have left
    run.over = true;
    this.#fate(rec, answer.fate, client);
    return answer.result;
  }

  #attempt(rec: Rec, run: Run, way: Way): Attempt {
    const refuse = (why: string, code: string) => {
      run.over = true; // asked before anything goes, so nothing of what was asked about is out
      run.handle?.withdraw?.();
      this.#never(rec, why, code);
      return false;
    };
    const open = () => {
      if (run.over) return false;
      if (this.#late(rec, way)) return refuse(noAnswerWords(way.machine ?? ''), 'offline');
      const now = rec.conversation === null ? null : way.conversation();
      return now === null || now === rec.conversation || refuse(CLEARED_WORDS, 'cleared');
    };
    return {
      pressedAt: rec.pressedAt,
      conversation: rec.conversation,
      open,
      hooks: (name) => this.#hooks(rec, name, open), // asked again before each copy: it may have waited for its channel
      made: (handle) => {
        run.handle = handle;
        handle.onProgress((progress) => this.#progress(rec, run, progress));
      },
      out: (attempt) => this.#out(rec, run, attempt, open),
    };
  }

  #hooks(rec: Rec, name: string, open: () => boolean): ActHooks {
    return {
      open,
      leaving: async (op) => {
        if (!open()) throw new Error('it was taken back');
        if (name === WAITED_SEND && op.ledger === null) throw new Error('its machine has not named the ledger that would know of it');
        rec.attempt = { opId: op.opId, opCreated: op.opCreated, executor: op.executor, ledger: op.ledger, name, ...(name === 'laneA.media' && rec.remaining != null && { caption: true as const }) };
        rec.stands = 'out';
        rec.asking = false;
        this.#say(rec);
        await this.#save(true);
      },
      noted: (op) => {
        if (rec.stands !== 'out' || rec.attempt === null || isPlain(rec.attempt) || rec.attempt.opId !== op.opId) return;
        rec.attempt = { ...rec.attempt, ledger: op.ledger };
        this.#saveSoon(true);
      },
    };
  }

  #progress(rec: Rec, run: Run, progress: ActProgress): void {
    if (run.over || rec.stands !== 'out') return;
    this.#asked(rec, progress === 'unknown');
  }

  async #out(rec: Rec, run: Run, attempt: KeptAttempt, open: () => boolean): Promise<boolean> {
    if (run.over) return false;
    const before = { stands: rec.stands, attempt: rec.attempt };
    rec.attempt = attempt;
    rec.stands = 'out';
    this.#say(rec);
    try {
      await this.#save(false);
    } catch (error) {
      this.deps.log(`a message to ${rec.to} could not be written down, so it is not sent: ${(error as Error).message}`);
      if (run.over) return false;
      Object.assign(rec, before);
      if (!run.left) {
        run.over = true;
        this.#never(rec, UNRECORDED_WORDS, 'unrecorded');
      }
      return false;
    }
    if (!open()) return false; // the write took a moment, in which a Cancel, a /clear or its time's end may have come
    run.left = true;
    return true;
  }

  // ---- What ends it ------------------------------------------------------------------------------------------------------

  async cancel(id: string, press: number): Promise<Won> {
    const rec = this.#recs.get(id);
    if (rec === undefined || rec.press !== press || rec.boxing !== null || rec.choosing) return false;
    if (waited(rec)) return rec.stands !== 'asks' && this.#disarm(rec, NO_LONGER_WORDS(rec.machine ?? ''));
    if (rec.stands !== 'ready' && rec.stands !== 'out') return false;
    if (rec.run === null ? rec.stands !== 'ready' : !rec.run.take()) return false;
    this.#never(rec, null, null);
    return true;
  }

  /** The window's own end of a press it did not hand over, or its better words for why one did not go. */
  end(id: string, press: number, end: { is: 'back' | 'landed' | 'not-sent' | 'unknown'; why?: string; code?: string }, client: ClientRef): void {
    const rec = this.#recs.get(id);
    if (rec === undefined || rec.press !== press) return;
    const { why = null, code = null } = end;
    if (rec.stands === 'not-sent' && end.is === 'not-sent' && why !== null) return this.#end(rec, 'not-sent', why, code);
    if (this.#pressed(id, press, client) === null) return;
    rec.holder = null;
    if (rec.run !== null) rec.run.over = true;
    switch (end.is) {
      case 'back':
        return this.#never(rec, null, null);
      case 'landed':
        return this.#fate(rec, { is: 'landed', messageUuid: null, queueId: null });
      case 'not-sent':
        return this.#never(rec, why ?? notSentWords('it didn’t go'), code);
      case 'unknown':
        return this.#end(rec, 'unknown', why ?? unknownWords(rec.machine), null);
    }
  }

  /**
   * Edit: its words are a window's to change, and it ends. Dismiss: it is drawn no more, and ends once its terminal has said
   * what became of it and the draft that holds its words is gone: until then that draft is no one's to show or send.
   */
  async close(id: string, press: number, as: 'edit' | 'dismiss', client: ClientRef): Promise<Won> {
    const rec = this.#recs.get(id);
    if (rec === undefined || rec.press !== press || rec.hidden || rec.boxing !== null || rec.choosing) return false;
    const { stands } = rec;
    if (stands !== 'not-sent' && stands !== 'unknown' && !waited(rec) && !(stands === 'taken' && as === 'dismiss')) return false;
    if (waited(rec)) {
      const won = await this.#disarm(rec, rec.why ?? NO_LONGER_WORDS(rec.machine ?? ''));
      if (won !== true) return won;
      if (this.#recs.get(id) !== rec || rec.press !== press || rec.stands !== 'not-sent' || rec.boxing !== null) return false;
    }
    if (as === 'edit' && hasEnded(client)) return false; // no window has the words, so the line keeps them
    if (as === 'edit' && (rec.wait !== null || rec.whose !== null)) {
      rec.boxing = client;
      this.#watch(client);
      this.deps.gone(rec.id);
      return true;
    }
    if (rec.wait !== null) this.#forget(rec);
    if (as === 'edit' || rec.kind !== 'message') return this.#drop(rec), true;
    rec.hidden = true;
    this.#saveSoon(false);
    this.#settled(rec);
    return true;
  }

  /** The window that won its Edit has its words in its box. */
  boxed(id: string): void {
    const rec = this.#recs.get(id);
    if (rec?.boxing != null) this.#drop(rec);
  }

  seen(id: string): void {
    const rec = this.#recs.get(id);
    if (rec === undefined || rec.stands !== 'landed' || rec.seen) return;
    rec.seen = true;
    this.#settled(rec);
  }

  /** Whether nothing is left of it to show or to wait for: then it goes, else it is said. */
  #settled(rec: Rec): void {
    if (rec.draft === null && this.deps.pinned?.(rec.id) !== true && (rec.hidden ? !this.#awaited(rec) : rec.stands === 'landed' && rec.seen)) this.#drop(rec);
    else this.#say(rec);
  }

  /** No start goes by it any more. */
  unpinned(id: string): void {
    const rec = this.#recs.get(id);
    if (rec === undefined) return;
    this.#settled(rec);
    this.#saveSoon(false);
  }

  #onDisk(rec: Rec): boolean {
    return rec.here !== true && onDisk(rec) || ((rec.stands === 'landed' || rec.hidden) && this.deps.pinned?.(rec.id) === true);
  }

  /** Whether a terminal may still say what became of it. */
  #awaited(rec: Rec): boolean {
    return rec.stands === 'taken' || (rec.stands === 'unknown' && rec.attempt?.key !== undefined);
  }

  words(id: string, is: { of?: string; draft?: string | null; stored?: boolean; text?: string; doc?: unknown; less?: true; remaining?: Remaining }): void {
    const rec = this.#recs.get(id);
    if (rec === undefined || (is.of !== undefined && is.of !== rec.draft)) return;
    const { draft } = rec;
    const was = this.#onDisk(rec);
    if (is.draft !== undefined) Object.assign(rec, { draft: is.draft, stored: is.draft !== null && is.draft === rec.draft && rec.stored });
    if (is.stored !== undefined) rec.stored = is.stored;
    // A draft can be read either side of a recovered commit's answer.
    if (is.remaining !== undefined && !rec.less) rec.remaining = is.remaining;
    if (is.text !== undefined) Object.assign(rec, rec.less && is.remaining ? is.remaining : { text: is.text, doc: is.doc ?? null });
    const { less } = rec;
    if (is.less) Object.assign(rec, { less: true, files: false });
    if ((draft !== rec.draft || less !== rec.less) && (was || this.#onDisk(rec))) this.#saveSoon(false);
    this.#settled(rec);
  }

  /** Nothing of this press went. With `why` it stands `not-sent`; with doubt it is again what it was. */
  #never(rec: Rec, why: string | null, code: string | null): void {
    if (rec.doubt) return this.#end(rec, 'unknown', unknownWords(rec.machine), null);
    if (why === null) return this.#drop(rec);
    this.#end(rec, 'not-sent', why, code);
  }

  #fate(rec: Rec, fate: Fate, client?: ClientRef): void {
    if (this.#stopped) return; // a quit closes every link: its messages are asked about when the app is back
    switch (fate.is) {
      case 'media': {
        const op = rec.attempt;
        if (!op || isPlain(op) || !op.caption) return this.#fate(rec, { is: 'landed', messageUuid: null, queueId: null });
        Object.assign(rec, rec.remaining ?? { text: null, doc: null }, { less: true, files: false, remaining: null, attempt: null, run: null, asking: false, doubt: false });
        // The window may hand over just the caption now. A ledger answer after restart never authorizes a new send.
        if (!client || hasEnded(client) || fate.interrupted) {
          const reason = fate.interrupted || !client ? 'the connection was interrupted' : 'the window closed first';
          return this.#end(rec, 'not-sent', notSentWords(wordsAfterFiles(reason)), null);
        }
        this.#held(rec, client);
        this.#say(rec);
        this.#saveSoon(true);
        return;
      }
      case 'landed':
        if (rec.kind !== 'message') return this.#drop(rec);
        this.#wentBefore(rec);
        this.#stand(rec, { stands: 'landed', messageUuid: fate.messageUuid, queueId: fate.queueId, asking: false, hold: null, why: null, code: null, doubt: false });
        // a waited send says so only of one that is in the conversation
        if (attemptedWaiting(rec)) {
          // A box keeps its document, not the serialized pastes. Only file the original words when
          // they are exactly what went, never wire framing or a later conversation's version.
          const { wait, conversation, goes, doc } = rec;
          this.#forget(rec);
          if (wait?.lane === 'B' && conversation && goes && rec.text === goes.trim() && (doc as { from?: string } | null)?.from === 'box') {
            try {
              if (this.deps.waits?.mine(wait.binding) === true) this.deps.way(rec.to).rememberWaited?.(conversation, goes);
            } catch { /* history cannot change what happened to the message */ }
          }
        }
        this.#saveSoon(false);
        return this.#thin();
      case 'taken':
        if (fate.key !== undefined && rec.attempt !== null) rec.attempt = { ...rec.attempt, key: fate.key };
        this.#stand(rec, { stands: 'taken', asking: false, hold: fate.hold ?? null, why: null });
        this.#saveSoon(false);
        return this.#follow(rec);
      case 'not-sent':
        return this.#never(rec, fate.why, fate.code);
      case 'unknown':
        if (fate.key !== undefined && rec.attempt !== null) rec.attempt = { ...rec.attempt, key: fate.key };
        this.#wentBefore(rec);
        this.#end(rec, 'unknown', fate.why, null);
        return this.#follow(rec);
      case 'waited':
        return this.#cameBack(rec, fate.why);
      case 'later':
        return this.#ask(rec);
    }
  }

  #end(rec: Rec, stands: 'not-sent' | 'unknown', why: string, code: string | null): void {
    this.#stand(rec, { stands, why, code, asking: false, hold: null, holder: null, run: null });
    this.#saveSoon(false);
  }

  #stand(rec: Rec, is: Partial<Rec>): void {
    this.#unwatch(rec);
    Object.assign(rec, is);
    this.#settled(rec);
    this.#tend(rec.to);
    for (const settled of [...this.#settles]) settled();
  }

  #drop(rec: Rec): void {
    this.#unwatch(rec);
    if (this.#recs.get(rec.id) !== rec) return;
    this.#recs.delete(rec.id);
    if (rec.run !== null) rec.run.over = true;
    if (rec.wait !== null) this.#forget(rec);
    this.#saveSoon(false);
    if (rec.boxing === null) this.deps.gone(rec.id);
    this.#tend(rec.to);
    for (const settled of [...this.#settles]) settled();
  }

  /**
   * RW11 H3: the records of machines the org removed go, in one write with `mark`; how many messages each had that waited
   * or asked, and are sent to nobody now. A chat's start keeps its own. A message that didn't go, or that nobody can say
   * went, stays with its window while that has its words (`here`), and leaves the disk, which never had them or loses them.
   * One enrolled again keeps its records: its ledger still says what became of them.
   */
  async departed(told: Departures, mark: Mark): Promise<Map<string, number>> {
    const unsent = new Map<string, number>();
    for (const rec of [...this.#recs.values()]) {
      const machine = isAddress(rec.to) ? machineOf(rec.to) : null;
      if (machine === null || told.get(machine)?.is !== 'removed' || this.deps.pinned?.(rec.id) === true) continue;
      if (rec.kind === 'message' && rec.text !== null && !rec.back && !rec.hidden && ['not-sent', 'unknown', 'out'].includes(rec.stands)) {
        rec.here = true;
        if (rec.wait !== null && rec.stands !== 'out') this.#forget(rec);
        continue;
      }
      if (!this.#onDisk(rec) && !rec.back) continue;
      if (rec.stands === 'waits' || rec.back) unsent.set(machine, (unsent.get(machine) ?? 0) + 1);
      this.#drop(rec);
    }
    this.deps.store.mark = mark;
    await this.#save(true).catch((error: Error) => {
      this.deps.log(`what became of the messages to a machine that is gone could not be written: ${error.message}`);
      this.#writeAgain();
    });
    return unsent;
  }

  // ---- A message that waits for its machine ------------------------------------------------------------------------------

  /** Revisit a failed probe or read on unlock. An unlock during either is not lost to the old answer. */
  unlocked(): void {
    this.#unlocks++;
    if (this.#retryKeychain !== null) clearTimeout(this.#retryKeychain);
    this.#retryKeychain = null;
    if (this.#keychain === 'unavailable') this.#keychain = null;
    for (const rec of this.#recs.values()) rec.readAt = 0;
    this.#look();
    for (const to of this.#tended.keys()) this.#turn(to);
  }

  /** No unlock notice (for instance a transient failure at startup): one slow retry shared by all the lines still interested. */
  #retryLocked(): void {
    if (this.#stopped || this.#retryKeychain !== null) return;
    this.#retryKeychain = setTimeout(() => this.unlocked(), 60_000);
    this.#retryKeychain.unref?.();
  }

  async #probe(waits: Waits): Promise<void> {
    this.#keychain = 'checking';
    const before = this.#unlocks;
    const usable = await waits.usable().catch(() => false);
    if (this.#stopped) return;
    this.#keychain = usable ? 'usable' : before === this.#unlocks ? 'unavailable' : null;
    if (this.#keychain === 'unavailable') this.#retryLocked();
    for (const to of this.#tended.keys()) this.#turn(to);
  }

  /** Either the exact standing under which the person may choose to wait, or a closed reason safe for the log. */
  #mayWait(rec: Rec) {
    const { waits } = this.deps;
    if (waits === undefined) return 'no-store';
    if (rec.stands !== 'not-sent') return 'not-unsent';
    if (rec.text === null) return 'no-words';
    if (rec.hidden) return 'hidden';
    if (rec.less) return 'partial';
    if (rec.doubt) return 'uncertain';
    if (rec.boxing !== null) return 'editing';
    if (rec.code !== 'offline' && rec.code !== WAITED) return 'other-refusal';
    const reach = this.deps.way(rec.to).reach;
    if (reach === null) return 'no-link';
    if (reach.up()) return 'reachable';
    const under = waits.under(rec.to);
    if (typeof under === 'string') return under;
    if (this.#keychain === null) void this.#probe(waits);
    if (this.#keychain === 'unavailable') return 'keychain-unavailable';
    return this.#keychain === 'usable' ? under : 'keychain-pending';
  }

  /** "Send when X is back": true once its words and the record are on the disk. */
  async wait(id: string, press: number, goes: string): Promise<boolean> {
    const rec = this.#recs.get(id);
    const { waits } = this.deps;
    if (waits === undefined || rec === undefined || rec.press !== press || rec.choosing || !plainWaitedText(goes)) return false;
    const under = this.#mayWait(rec);
    if (typeof under === 'string') return false;
    const until = this.deps.now() + WAITS_MS;
    const held = rec.wait;
    rec.choosing += 1;
    rec.whose = under.binding;
    const kept = await waits.keep(rec.to, id, under, { text: rec.text!, doc: rec.doc ?? null, goes }).catch(() => false);
    if (this.#recs.get(id) !== rec || rec.press !== press || rec.stands !== 'not-sent' || rec.hidden || rec.boxing !== null) {
      rec.choosing -= 1;
      if (rec.wait === null) void this.#off(id); // something else was done with it meanwhile
      return false;
    }
    const before = { stands: rec.stands, code: rec.code, back: false, why: UNKEPT_WORDS };
    if (!kept || waits.stands(rec.to, under) === 'no') {
      rec.choosing -= 1;
      if (rec.wait === null) void this.#off(id);
      return (this.#stand(rec, before), false);
    }
    Object.assign(rec, { wait: { until, ...under, point: rec.point }, goes, stands: 'waits', why: null, code: null, back: false, waitable: false, attempt: null, run: null, tries: 0, nextAt: 0 } satisfies Partial<Rec>);
    delete rec.here;
    const { wait } = rec;
    try {
      await this.#save(true); // said only once it is there
    } catch (error) {
      this.deps.log(`a message to ${rec.to} could not be written down, so it does not wait: ${(error as Error).message}`);
      if (rec.wait !== wait) {
        rec.choosing -= 1;
        return false;
      }
      Object.assign(rec, { ...before, wait: { ...wait!, until: held?.until ?? until, point: null } } satisfies Partial<Rec>);
      const over = await this.#unarmed(rec);
      rec.choosing -= 1;
      if (this.#recs.get(id) !== rec) return false;
      // refused, and there all the same, words and all: so it waits
      if (!over && rec.wait !== null) return this.#stand(rec, { stands: 'waits', wait, why: null, code: null }), true;
      if (held === null && rec.wait !== null) {
        this.#forget(rec); // those of one that waited before were safe, and stay so
        this.#saveSoon(true); // of this one the disk has nothing, as before
      }
      this.#stand(rec, {});
      return false;
    }
    rec.choosing -= 1;
    if (rec.wait !== wait || !waited(rec)) return false;
    this.#stand(rec, {});
    return true;
  }

  /**
   * It waits no more, by a person's word: said once no later run can send it, for that is on the disk, or its words are off
   * it. Meanwhile nothing sends it. False where it had gone out.
   */
  async #disarm(rec: Rec, why: string): Promise<Won> {
    if (rec.run !== null && !rec.run.take()) return false;
    if (rec.run === null && rec.stands === 'out') return false; // of an earlier run: it is being asked about
    const { wait } = rec;
    const was = { stands: rec.stands === 'out' ? 'waits' : rec.stands, why: rec.why, code: rec.code, back: rec.back, wait, attempt: null, run: null, asking: false } satisfies Partial<Rec>;
    Object.assign(rec, { ...was, stands: 'not-sent', why, code: WAITED, back: false, wait: wait && { ...wait, point: null } } satisfies Partial<Rec>);
    rec.choosing += 1;
    const written = await this.#unarmed(rec);
    rec.choosing -= 1;
    if (this.#recs.get(rec.id) !== rec) return written;
    if (written || rec.wait === null) return this.#stand(rec, {}), true;
    this.#stand(rec, was);
    return 'unsaved';
  }

  /** True once no later run has it as one that waits. Where that can't be written, and one would, its words go off the disk instead, if they are here. */
  async #unarmed(rec: Rec): Promise<boolean> {
    try {
      await this.#save(true);
      return true;
    } catch (error) {
      this.deps.log(`that a message to ${rec.to} waits no more could not be written down: ${(error as Error).message}`);
      this.#writeAgain();
      if (rec.wait === null || !this.deps.store.waits(rec.id)) return true;
      if (rec.goes === null || !(await this.#off(rec.id))) return false;
      rec.wait = null; // a quit asks about it
      return true;
    }
  }

  /** The same of one that main itself ended, and says so at once: till it is written nothing else is done with it, or a wait begun meanwhile would lose its words to this one's end. */
  async #byItself(rec: Rec): Promise<void> {
    rec.choosing += 1;
    const writing = (rec.writing = this.#unarmed(rec));
    await writing;
    if (rec.writing === writing) rec.writing = null;
    rec.choosing -= 1;
    if (this.#recs.get(rec.id) === rec) this.#turn(rec.to);
  }

  /** What main itself did with it is written: a person's word on the line it said comes after that. */
  async written(id: string): Promise<void> {
    for (let rec = this.#recs.get(id); rec?.writing != null; rec = this.#recs.get(id)) await rec.writing;
  }

  /** What its machine said to a message that waited. */
  #cameBack(rec: Rec, why: Extract<Fate, { is: 'waited' }>['why']): void {
    const machine = rec.machine ?? '';
    const over = { attempt: null, run: null, asking: false } as const;
    if (rec.wait === null) return this.#stand(rec, { ...over, stands: 'not-sent', why: STANDING_WORDS, code: WAITED, back: true });
    switch (why) {
      case 'again':
        this.#stand(rec, { ...over, stands: 'waits', why: null, nextAt: this.deps.now() + TRY_AGAIN_MS[Math.min(rec.tries, TRY_AGAIN_MS.length - 1)]!, tries: rec.tries + 1 });
        return this.#saveSoon(true);
      case 'late':
        return this.#tooLate(rec);
      case 'standing':
        this.#forget(rec);
        this.#stand(rec, { ...over, stands: 'not-sent', why: STANDING_WORDS, code: WAITED, back: true });
        return this.#saveSoon(true);
      default:
        return this.#asks(rec, why === 'moved' ? MOVED_WORDS : why === 'stopped' ? STOPPED_WORDS(machine) : why === 'start' ? NOT_STARTED_WORDS(machine) : BACK_WORDS(machine));
    }
  }

  /** It is the person's to say again. Without its point nothing sends it by itself any more. */
  #asks(rec: Rec, why: string): void {
    if (rec.wait !== null) rec.wait = { ...rec.wait, point: null };
    this.#stand(rec, { stands: 'asks', why, back: true, attempt: null, run: null, asking: false });
    void this.#byItself(rec);
  }

  #tooLate(rec: Rec): void {
    if (rec.wait !== null) rec.wait = { ...rec.wait, point: null };
    this.#stand(rec, { stands: 'not-sent', why: LATE_WORDS(rec.machine ?? ''), code: WAITED, back: true, attempt: null, run: null, asking: false });
    void this.#byItself(rec);
  }

  /** A message that waited has gone, or may have: the conversation has moved on for those behind it. Before it is over itself, or the next would go. */
  #wentBefore(rec: Rec): void {
    if (!attemptedWaiting(rec)) return;
    for (const other of [...this.#recs.values()]) if (other !== rec && other.to === rec.to && other.stands === 'waits' && (other.run === null || other.run.take())) this.#asks(other, MOVED_WORDS);
  }

  /** Follows its machine while a message to the session waits, or may be chosen to. */
  #tend(to: string): void {
    const { waits } = this.deps;
    if (waits === undefined || this.#stopped) return;
    const mine = [...this.#recs.values()].filter((rec) => rec.to === to && rec.machine !== null && (rec.wait !== null || rec.stands === 'not-sent'));
    const held = this.#tended.get(to);
    if (mine.length === 0) {
      this.#tended.delete(to);
      return held?.off();
    }
    const lane = mine.find((rec) => rec.wait !== null)?.wait?.lane ?? null;
    if (held === undefined || held.asked !== (lane !== null)) {
      held?.off();
      const changed = () => {
        for (const rec of this.#recs.values()) if (rec.to === to) Object.assign(rec, { tries: 0, nextAt: 0 });
        this.#turn(to);
      };
      const offs = [this.deps.way(to).reach?.onChange(changed) ?? (() => {}), lane === null ? () => {} : waits.follow(to, lane)];
      this.#tended.set(to, { asked: lane !== null, off: () => offs.forEach((off) => off()) });
    }
    this.#turn(to);
  }

  /** What is due for the session's messages that wait, as its machine and the clock stand now. A change it makes itself is looked at after it. */
  #turn(to: string): void {
    if (this.#turning.has(to)) return void this.#turning.set(to, true);
    do {
      this.#turning.set(to, false);
      this.#turned(to);
    } while (this.#turning.get(to));
    this.#turning.delete(to);
  }

  #turned(to: string): void {
    const { waits } = this.deps;
    if (waits === undefined || this.#stopped) return;
    const reach = this.deps.way(to).reach;
    const now = this.deps.now();
    const all = [...this.#recs.values()].filter((rec) => rec.to === to && rec.kind === 'message' && rec.boxing === null).sort((a, b) => a.pressedAt - b.pressedAt);
    for (const rec of all) this.#say(rec, true);
    for (const rec of all) {
      if (rec.wait === null || now < rec.wait.until) continue;
      if (rec.stands === 'waits' && !rec.choosing && (rec.run === null || rec.run.take())) this.#tooLate(rec);
    }
    this.#arm();
    const waiting = all.filter((rec) => rec.stands === 'waits' && rec.wait !== null);
    if (reach === null || !reach.channel()) {
      // "X is back" is not so any more; it asks again when it is
      if (reach?.up() !== false) return;
      for (const rec of all) {
        if (rec.stands !== 'asks' || rec.wait === null || rec.choosing || now >= rec.wait.until || rec.why !== BACK_WORDS(rec.machine ?? '')) continue;
        this.#stand(rec, { stands: 'waits', why: null, back: false });
        this.#saveSoon(true);
      }
      return;
    }
    const [next] = waiting;
    if (next === undefined) return;
    const takes = waits.takes(to, next.wait!.lane);
    if (takes === 'not-yet') return;
    const first = all.find((rec) => waited(rec) || rec.back || (rec.choosing && rec.wait !== null))!; // the oldest that isn't decided
    if (first.stands === 'out' || first.run !== null || first.choosing) return;
    if (takes === 'asks' || first !== next || next.wait!.point === null) {
      for (const rec of waiting) this.#asks(rec, BACK_WORDS(rec.machine ?? ''));
      return;
    }
    if (now < next.nextAt || waits.stands(to, next.wait!) !== 'yes') return;
    // A read already in progress will wake this turn. It is not a failed dispatch and spends no retry.
    if (next.goes === null) void this.#read(next);
    else void this.#go(next);
  }

  async #go(rec: Rec): Promise<void> {
    const way = this.deps.way(rec.to);
    const { wait } = rec;
    const run = (rec.run = new Run());
    const { goes } = rec;
    const point = wait!.point;
    // nothing awaited between the look and the act: from there `take` decides
    if (run.over || rec.wait !== wait || rec.run !== run) return;
    const takes = () => this.deps.waits!.takes(rec.to, wait!.lane) === 'sends'; // of the channel there is by now
    if (goes === null || point === null || way.sendWaited === undefined || !takes()) {
      Object.assign(rec, { run: null, nextAt: this.deps.now() + TRY_AGAIN_MS.at(-1)! });
      return this.#arm();
    }
    const open = () => !run.over && rec.wait === wait && this.deps.now() < wait!.until && this.deps.waits!.stands(rec.to, wait!) === 'yes' && takes();
    let fate: Fate;
    try {
      fate = await way.sendWaited(
        { text: goes, point, standing: wait!.mark, until: wait!.until },
        {
          hooks: (name) => this.#hooks(rec, name, open),
          made: (handle) => {
            run.handle = handle;
            handle.onProgress((progress) => this.#progress(rec, run, progress));
          },
        },
      );
    } catch (error) {
      this.deps.log(`a message that waited for ${rec.to} failed: ${(error as Error).message}`);
      fate = run.handle === null ? { is: 'waited', why: 'again' } : { is: 'unknown', why: unknownWords(rec.machine) };
    }
    if (run.over) return;
    run.over = true;
    this.#fate(rec, fate);
  }

  /** Those whose person is known by now not to be who is signed in here go, whatever the store told of their words; the others' words are read. */
  #look(): void {
    for (const rec of [...this.#recs.values()]) {
      if (rec.whose !== null && this.deps.waits!.mine(rec.whose) === false) this.#notTheirs(rec);
      else if (rec.wait !== null) void this.#read(rec);
    }
  }

  /** Its words, off the disk: once they are known to be the person's who is signed in here. */
  async #read(rec: Rec): Promise<void> {
    const { wait } = rec;
    if (wait === null || rec.goes !== null || rec.reading || this.deps.now() < rec.readAt || this.deps.waits!.mine(wait.binding) !== true) return;
    rec.reading = true;
    const before = this.#unlocks;
    const read = await this.deps.waits!.read(rec.to, rec.id, wait.lane).catch(() => ({ is: 'locked' }) as const);
    rec.reading = false;
    // whatever was decided of it meanwhile, these are its words while they are kept under the same
    if (this.#recs.get(rec.id) !== rec || rec.wait === null || rec.wait.binding !== wait.binding || rec.wait.mark !== wait.mark || rec.goes !== null) return;
    if (read.is === 'locked') {
      if (before !== this.#unlocks) return this.#read(rec);
      rec.readAt = this.deps.now() + TRY_AGAIN_MS.at(-1)!;
      return this.#retryLocked();
    }
    if (read.is === 'gone') return this.#lostWords(rec.id);
    const { text, doc, goes } = read.words;
    Object.assign(rec, { goes, text: rec.text ?? text, doc: rec.doc ?? doc });
    this.#say(rec);
    if (rec.stands === 'waits') this.#turn(rec.to);
  }

  /** Its words are off the disk: what this Mac may keep of the session is over, or nobody can open them. It says nothing of where the message is. */
  #lostWords(id: string): void {
    const rec = this.#recs.get(id);
    if (rec === undefined || rec.wait === null) return;
    if (this.deps.waits!.mine(rec.wait.binding) === false) return this.#notTheirs(rec);
    const why = rec.text === null || this.deps.waits!.stands(rec.to, rec.wait) !== 'no' ? UNREADABLE_WORDS : STANDING_WORDS;
    const waiting = rec.stands === 'waits' || rec.stands === 'asks';
    if (waiting && rec.run !== null && !rec.run.take()) return; // it stands `out` in a moment
    rec.wait = null;
    if (waiting) this.#stand(rec, { stands: 'not-sent', why, code: WAITED, back: true, attempt: null, run: null, asking: false });
    this.#saveSoon(true);
  }

  /** Somebody else is signed in here, or nobody: nothing a message that waited says is theirs, wherever its words are by now. */
  #othersNow(): void {
    for (const rec of [...this.#recs.values()]) if (rec.whose !== null) this.#notTheirs(rec);
  }

  /** What may have left is known still, without its words. */
  #notTheirs(rec: Rec): void {
    Object.assign(rec, { wait: null, whose: null });
    const taken = rec.run?.take() ?? false;
    if (taken || rec.stands === 'waits' || rec.stands === 'asks' || rec.stands === 'not-sent' || rec.stands === 'ready') this.#drop(rec);
    else {
      Object.assign(rec, { text: null, doc: null, goes: null, back: false });
      this.#say(rec);
    }
    this.#saveSoon(true);
  }

  /** Its words are the store's no more. */
  #forget(rec: Rec): void {
    rec.wait = null;
    void this.#off(rec.id);
  }
  async #off(id: string): Promise<boolean> {
    const gone = (await this.deps.waits?.forget(id).catch(() => false)) ?? false;
    if (!gone) this.deps.log('the words of a message could not be deleted'); // the next start's sweep does
    return gone;
  }

  /** Wakes at the next end of a wait, or the next try. */
  #arm(): void {
    if (this.#clock !== null) clearTimeout(this.#clock);
    this.#clock = null;
    const now = this.deps.now();
    const due = [...this.#recs.values()].flatMap((rec) => (rec.stands === 'waits' && rec.wait !== null ? [rec.wait.until, ...(rec.nextAt > now ? [rec.nextAt] : [])] : []));
    if (due.length === 0) return;
    this.#clock = setTimeout(() => [...this.#tended.keys()].forEach((to) => this.#turn(to)), Math.max(0, Math.min(...due) - now));
    this.#clock.unref?.();
  }

  // ---- What is waited for ------------------------------------------------------------------------------------------------

  /**
   * To another machine: a message that hasn't left and can't, GRACE_MS after its press, never will (never later, by
   * itself). One pressed after the link was said to be down waits for nothing: its view was not current any more.
   */
  #grace(rec: Rec, firstBy = Infinity): void {
    this.#unwatch(rec);
    const way = this.deps.way(rec.to);
    const { reach, machine } = way;
    if (reach === null || machine === null) return;
    if (!reach.up() || this.deps.now() >= firstBy) return this.#never(rec, noAnswerWords(machine), 'offline');
    if (reach.stood?.(rec.pressedAt) === false) return this.#never(rec, awayWords(machine), 'offline'); // the last step of an older press: an edit's, after its rewind
    const until = rec.pressedAt + GRACE_MS;
    const lost = () => {
      const now = this.deps.now();
      rec.backBy ??= { at: now < until ? until : now + SWAP_MS, inherited: false };
    };
    if (!reach.channel()) {
      if (firstBy < Infinity) rec.backBy = { at: Math.min(until, firstBy), inherited: true };
      else lost();
    }
    const look = () => {
      if (rec.off !== off) return;
      const late = this.#late(rec, way);
      if (reach.channel()) delete rec.backBy;
      else lost();
      if (late) expire(noAnswerWords(machine));
    };
    // files on their way break off themselves (../machines/remote/send-parts.ts), and their message with them
    const slept = () => void (rec.off === off && !(rec.run?.uploading && rec.run.handle === null) && expire(awayWords(machine)));
    const expire = (why: string) => {
      if (rec.stands !== 'ready' && rec.stands !== 'out') return this.#unwatch(rec);
      // Confirmed files are already in the terminal, but their words have not left the window.
      if (rec.stands === 'out' && rec.less && rec.run === null && rec.attempt === null) {
        return this.#end(rec, 'not-sent', notSentWords(wordsAfterFiles('the connection was interrupted')), 'offline');
      }
      if (rec.run === null ? rec.stands !== 'ready' : !rec.run.take()) return; // a copy is out: asked about, and it may yet be proved never to have come
      this.#never(rec, why, 'offline');
    };
    // The timer can wake just before the wall-clock deadline. A silent link may give us no other change to check.
    const deadline = Math.min(firstBy, until);
    const wake = () => {
      const left = deadline - this.deps.now();
      if (left > 0) timer = setTimeout(wake, left);
      else look();
    };
    let timer = setTimeout(wake, Math.max(0, deadline - this.deps.now()));
    const changed = reach.onChange(look, lost, slept);
    const off = () => {
      delete rec.backBy;
      clearTimeout(timer);
      changed();
    };
    rec.off = off;
  }

  /** Past its time with no channel. One whose files are still going up has until the link is said to be down. */
  #late(rec: Rec, { reach }: Way): boolean {
    // While the prefixes are in flight sendParts counts grace from the loss, not from
    // the press. Only the final operation gets a handle; Cancel remains free to take it back.
    if (rec.run?.uploading && rec.run.handle === null) return false;
    const now = this.deps.now();
    if (reach === null) return false;
    // After sleep, acts drain before the timer or return notice runs. A first Send may have less time left.
    if (rec.run === null && rec.files && !rec.backBy?.inherited) return now >= rec.pressedAt + GRACE_MS && !reach.up();
    return now >= (rec.backBy?.at ?? Infinity) || (now >= rec.pressedAt + GRACE_MS && !reach.channel());
  }

  /** One that may have left and whose answer this process does not wait for: its ledger is asked, to the horizon. */
  #ask(rec: Rec): void {
    this.#unwatch(rec);
    const { attempt } = rec;
    if (attempt === null || isPlain(attempt)) return this.#end(rec, 'unknown', unknownWords(rec.machine), null);
    const mine = () => this.#recs.get(rec.id) === rec && rec.stands === 'out' && rec.attempt === attempt;
    void this.deps.way(rec.to).ask(attempt, (is) => void (mine() && this.#asked(rec, is))).then(
      (fate) => void (mine() && this.#fate(rec, fate)),
      (error: Error) => {
        this.deps.log(`asking what became of a message to ${rec.to} failed: ${error.message}`);
        if (mine()) this.#fate(rec, { is: 'unknown', why: unknownWords(rec.machine) });
      },
    );
  }

  /** A terminal's word on what it has, or may have: `unknown` waits for it too, for as long as someone could say. */
  #follow(rec: Rec): void {
    if (this.#recs.get(rec.id) !== rec) return;
    this.#unwatch(rec);
    const { attempt } = rec;
    if (attempt === null || (rec.stands === 'unknown' && attempt.key === undefined)) return;
    let over = false;
    const off = this.deps.way(rec.to).follow(attempt, (fate, ended = false) => {
      if (over || this.#recs.get(rec.id) !== rec || (rec.stands !== 'taken' && rec.stands !== 'unknown')) return;
      if (ended && rec.attempt?.key !== undefined) {
        rec.attempt = { ...rec.attempt, key: undefined }; // nobody is left who knows it by that
        this.#saveSoon(false);
      }
      if (fate.is === 'unknown' && rec.stands === 'unknown') return ended ? this.#settled(rec) : undefined;
      if (fate.is === 'taken' && rec.stands === 'taken') {
        if ((fate.hold ?? null) === rec.hold) return;
        rec.hold = fate.hold ?? null;
        return this.#say(rec);
      }
      over = true;
      this.#fate(rec, fate);
    });
    if (over) off();
    else
      rec.off = () => {
        over = true;
        off();
      };
  }

  /** A `ready` record is its window's until it is handed over: with the window gone, nobody will send it. */
  #held(rec: Rec, client: ClientRef): void {
    rec.holder = client;
    this.#watch(client);
  }

  #watch(client: ClientRef): void {
    if (this.#watched.has(client.id)) return;
    this.#watched.add(client.id);
    client.onGone(() => {
      this.#watched.delete(client.id);
      this.#unkept.delete(client.id);
      for (const rec of [...this.#recs.values()]) {
        if (rec.boxing?.id === client.id) {
          rec.boxing = null; // nobody can say that its words reached the box
          this.#say(rec);
        }
        if (rec.holder?.id !== client.id) continue;
        rec.holder = null;
        if (rec.stands === 'ready') this.#never(rec, WINDOW_GONE_WORDS, 'window-gone');
        else if (rec.stands === 'out' && rec.kind === 'message') {
          if (rec.less && rec.machine !== null) this.#end(rec, 'not-sent', notSentWords(wordsAfterFiles('the window closed first')), null);
          else this.#end(rec, 'unknown', unknownWords(rec.machine), null);
        }
      }
    });
  }

  #unwatch(rec: Rec): void {
    const { off } = rec;
    rec.off = null;
    off?.();
  }

  // ---- Stop and answers --------------------------------------------------------------------------------------------------

  /** A Stop or an answer to another machine, kept from the moment it may leave so that a quit does not forget it. */
  act(name: string, to: string, answered: { request: string; appearance: string | null } | null, client: ClientRef | null): ActRecord {
    const rec: Rec = {
      id: randomUUID(), kind: answered === null ? 'stop' : 'answer', to, machine: this.deps.way(to).machine, pressedAt: this.deps.now(), stands: 'ready', asking: false, hold: null, why: null, code: null, press: 1, hidden: false,
      after: false, less: false, files: false, doubt: false, text: null, doc: null, draft: null, stored: false, conversation: null, named: null, messageUuid: null, queueId: null, seen: false, request: answered?.request ?? null,
      appearance: answered?.appearance ?? null, lane: name.startsWith('laneA.') ? 'A' : 'B', attempt: null, ...FRESH,
    };
    const { open, leaving, noted } = this.#hooks(rec, name, () => true);
    let gone = client === null;
    const off = client?.onGone(() => (gone = true));
    return {
      hooks: {
        leaving: (op) => {
          this.#recs.set(rec.id, rec);
          return leaving(op);
        },
        noted,
        open,
      },
      ended: (fate) => {
        if (this.#recs.get(rec.id) !== rec || this.#stopped) return;
        off?.();
        // the window that pressed hears its own answer; with it gone, the next one that loads says it
        if (fate.is !== 'later' && (fate.is === 'landed' || !gone)) return this.#drop(rec);
        this.#fate(rec, fate);
      },
    };
  }

  // ---- A quit ------------------------------------------------------------------------------------------------------------

  unkept(client: ClientRef, to: string, held: boolean): void {
    this.#watch(client);
    const mine = this.#unkept.get(client.id) ?? new Set<string>();
    if (held) mine.add(to);
    else mine.delete(to);
    this.#unkept.set(client.id, mine);
  }

  /** What a quit now would lose of a person's words: each message its session is not known to have, and no stored draft holds. A terminal that has one may still refuse it. */
  lost(): Unkept {
    const messages = [...this.#recs.values()].filter((rec) => rec.kind === 'message' && rec.text !== null && !rec.stored && !rec.hidden && rec.stands !== 'landed' && (rec.wait === null || rec.choosing || this.#unsaved)).length;
    return { messages, drafts: new Set([...this.#unkept.values()].flatMap((held) => [...held])).size };
  }

  /** Resolves once nothing would be lost, or after `ms`: a message pressed as the app was quit is mostly a moment from its end. */
  async calm(ms: number): Promise<void> {
    if (this.lost().messages === 0) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#settles.delete(look);
        resolve();
      };
      const look = () => void (this.lost().messages === 0 && done());
      const timer = setTimeout(done, ms);
      this.#settles.add(look);
    });
  }

  // ---- What is written and said ------------------------------------------------------------------------------------------

  #asked(rec: Rec, is: boolean): void {
    if (rec.asking === is) return;
    rec.asking = is;
    this.#say(rec);
  }

  #save(sync: boolean): Promise<void> {
    return this.deps.store
      .save(() => [...this.#recs.values()].filter((rec) => this.#onDisk(rec)).map(kept), sync)
      .then(() => void (this.#unsaved = false), (error: unknown) => {
        this.#unsaved = true;
        throw error;
      });
  }
  #saveSoon(sync: boolean): void {
    void this.#save(sync).catch((error: Error) => {
      this.deps.log(`the record of a message could not be written: ${error.message}`);
      this.#writeAgain();
    });
  }
  /** Until the disk has what the book says. */
  #writeAgain(): void {
    if (this.#again !== null || this.#stopped) return;
    this.#again = setTimeout(() => {
      this.#again = null;
      if (this.#unsaved) this.#saveSoon(true);
    }, WRITE_AGAIN_MS);
    this.#again.unref?.();
  }

  /** `landed` ones no window looks for (a reply to a session never opened) are let go, oldest first. */
  #thin(): void {
    const landed = [...this.#recs.values()].filter((rec) => rec.stands === 'landed' && rec.draft === null && this.deps.pinned?.(rec.id) !== true);
    for (const rec of landed.slice(0, Math.max(0, landed.length - LANDED_KEPT))) this.#drop(rec);
  }

  // A record's own changes (notably the arrival of its words) and outside changes use the same decision.
  #say(rec: Rec, onlyOfferChange = false): void {
    if (this.#recs.get(rec.id) !== rec || rec.boxing !== null) return;
    const result = this.#mayWait(rec);
    const waitable = typeof result !== 'string';
    if (rec.machine !== null && rec.kind === 'message' && rec.stands === 'not-sent') {
      const reason = typeof result === 'string' ? result : 'offered';
      if (this.#offers.get(rec) !== reason) this.deps.log(`wait: ${reason}`);
      this.#offers.set(rec, reason);
    } else this.#offers.delete(rec);
    if (onlyOfferChange && rec.waitable === waitable) return;
    rec.waitable = waitable;
    this.deps.changed(shown(rec));
  }
}

/** It waits, or came back and asks, or is out by itself. */
const waited = (rec: Rec): boolean => rec.stands === 'waits' || rec.stands === 'asks' || (rec.stands === 'out' && attemptedWaiting(rec));
const attemptedWaiting = (rec: Rec): boolean => rec.attempt !== null && rec.attempt.name === WAITED_SEND;

/** What may have left, or did and isn't over for its draft, as one dismissed isn't; one with doubt stays as it was until its new attempt goes. */
const onDisk = (rec: Rec): boolean => rec.wait !== null || ['out', 'taken', 'unknown'].includes(rec.stands) || ((rec.stands === 'landed' || rec.hidden || (rec.less && rec.machine !== null)) && rec.draft !== null) || (rec.stands === 'ready' && rec.doubt);

function kept(rec: Rec): KeptIntent {
  const { id, kind, to, machine, pressedAt, conversation, named, draft, doubt, hidden, after, less, why, messageUuid, queueId, request, appearance, lane, attempt, wait } = rec;
  if (wait !== null) {
    // a press of this run's that didn't leave is over with it
    const press = rec.stands !== 'ready' ? { stands: rec.stands, why } : rec.doubt ? ({ stands: 'unknown', why: unknownWords(machine) } as const) : ({ stands: 'not-sent', why: QUIT_WORDS } as const);
    return { id, kind, to, machine, pressedAt, conversation, named, draft, doubt, hidden, after, less, messageUuid, queueId, request, appearance, lane, attempt, ...press, wait: { ...wait, back: rec.back || (rec.stands === 'ready' && !rec.doubt) } };
  }
  // A quit between the commit and the caption must not put the whole stored draft back in the box.
  if (less && machine !== null && !doubt && (rec.stands === 'not-sent' || rec.stands === 'ready' || (rec.stands === 'out' && attempt === null))) {
    return { id, kind, to, machine, pressedAt, stands: 'not-sent', conversation, named, draft, doubt, hidden, after, less, why: why ?? QUIT_WORDS, messageUuid, queueId, request, appearance, lane, attempt: null };
  }
  const stands = rec.stands === 'ready' || rec.stands === 'not-sent' || rec.stands === 'waits' || rec.stands === 'asks' ? 'unknown' : rec.stands;
  return { id, kind, to, machine, pressedAt, stands, conversation, named, draft, doubt, hidden, after, less, why: rec.stands === 'ready' ? unknownWords(machine) : why, messageUuid, queueId, request, appearance, lane, attempt };
}

function shown(rec: Rec): Intent {
  const { id, kind, to, machine, pressedAt, stands, asking, hold, why, code, press, hidden, after, less, doubt, text, doc, draft, messageUuid, queueId, seen, request, appearance, lane, waitable, back } = rec;
  const until = stands === 'waits' ? (rec.wait?.until ?? null) : null;
  return { id, kind, to, machine, pressedAt, stands, asking, hold, why, code, press, hidden, after, less, doubt, text, doc: doc ?? null, draft, messageUuid, queueId, seen, request, appearance, lane, waitable, until, back: back && (stands === 'asks' || stands === 'not-sent') };
}
