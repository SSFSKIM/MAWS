// One lane B session on another machine, as main follows it while a tab holds it (P5 O7 M2, docs/doperpowers/plans/
// 2026-10-28-p5-o7-remote-lane-b.md, "The record", "One subscription per session", "An idle session's stream", "The
// capability list"; Interfaces §J, §K). Its record, its stream and its capabilities, folded from the link and told to the
// renderer as the events it already consumes for a local session, emitted for the machine (`emitFrom`).
//
// - The record. `session.get` over the link (a `view` call), emitted as `session.changed {record, cause: 'live'}`, so the
//   sessions store holds a record under the address and the pane takes its started branch. A session the machine can't
//   place yet (null, or `grade`: a fresh session whose engine hasn't reported its id) is asked again at 0.5, 1, 2 and 4 s,
//   then the stream ends "can't place"; a later `start` (a click: the tab's interest read again) tries again. Board #525:
//   `grade` is also the word for a member below View there, so on a session the org rows list as another member's its
//   first one is said at once (`readRefused`, the reason `READ_REFUSED`, which the renderer words with whom to ask) while
//   the ladder asks on, quietly; an owner's stays "not placed yet". A read the
//   link could not carry (offline, a timeout, the machine's index unavailable) is asked again on the idle backoff without
//   counting. The subscription opens once the record is had.
// - The stream. One `full` subscription. Its parts become `session.status`, `session.queue`, `session.catalogChanged`
//   and, for the broker's items still waiting on a person, `attention.changed` for that session (the renderer never reads
//   `session.brokerItems`), unless the machine's attention feed follows it (P5 O7 M6 fix wave 1, `attentionFed`: the
//   feed's list is the machine's whole one, and the feed's cache is what a page is told again); its events `session.eventBatch`, coalesced per macrotask into batches of at most `batchMax`,
//   flushed before anything else is said. Every payload is read tolerantly first (the machine may be a newer build of the
//   wire's major: its unknown keys are dropped), and an event that still doesn't read is a gap (below).
// - Gaps. The first `subbed` of a subscription says nothing, nor does a later `replay`. A later `snapshot` (a relaunch, a
//   `/clear`) or `missing` (a range the journal lost), a fresh subscription's `missing` from a cursor this session held,
//   and an event too large to carry (`omitted`) each emit `remote.gap {appSessionId, launchId, at?}` before what follows.
//   A snapshot's is told at its `subbed`, before the launch's first event. A `missing` stream goes on from what the
//   machine still has of the launch (lane B's streams from the launch's start), so its hole ends at the first event it
//   delivers: its gap is told just before that event, with its place (`at`), or with none when the stream ends or answers
//   another `subbed` first; an omitted event's names its own place.
// - Idle. An `ended('unavailable')` is a placed session that isn't live (released as idle, or the host parked): the stream
//   is `idle`, its status forgotten. Each try of a subscription places the session on the machine's engine host (waking a
//   parked one) and reports the session as watched, which restarts the machine's park clock (O5's landing audit), so it
//   is not tried again blindly. A run's subscription refused `grade` with the record had, before any was granted (the
//   machine's endpoint holding a session it has just seen sminos's first record of closed for a moment), is subscribed
//   again on the record read's steps, the lane awaiting, then ends as any. While the session's checkout feed carries its record (`followed`, P5 O7 M4), it is
//   subscribed again from its cursor only when the record says it runs (its holder `self`) or names another engine
//   session (`recordChanged`), or when the feed opens again (`kick`: what changed meanwhile went untold). Without such a
//   feed (a peer without `rl2.feeds`) it is tried on a backoff from 1 s doubling to `idleProbeMaxMs`, well past the
//   machine's park window, so the host parks between tries. `kick` subscribes at once (a resume this app asked for, the
//   feed's opening). A record that says the session runs while a try is still out, unanswered (the opening's first try
//   too: fix wave 2), is kept for that try, and taken once it ends `unavailable` (one more try, each record at most once); a feed that stops following (`unfollowed`: a next
//   channel's peer without feeds) puts a waiting stream on the backoff (fix wave 1). `removed` and `closed` end it for
//   good; any other end ends the stream with its reason.
// - P5 O7 M8 ("Operations and panel events"; Interfaces §U): the machine's notices beside the stream's state, each its
//   local event under the machine's address: `{operation}` as `session.operation`, `{subagents}` as
//   `fs.subagentsChanged`, `{workflow}` as `fs.workflowChanged`, `{tasks}` as `fs.tasksChanged`. `{side}` says nothing of
//   its own: it follows a side question's completion, its `operation`, which the side store already patches its log from
//   or lists it again on (src/renderer/src/side/store.ts, `onSideOperation`). A completion the channel lost is asked of
//   the machine at every `subbed` (each opening, the link's own resubscriptions included) for the receipts this
//   session's waiters hold (`awaitOperation`, from the adapter's receipts): `session.operations` answers each with its
//   completion (emitted), `pending` (kept for its part) or `unknown` (settled as failed, LOST_OPERATION). A completion is
//   emitted once, a late one once more; one for an opId settled here is dropped. An `ended('behind')` (a notice past
//   the machine's bound) opens again from the cursor at once, and that opening asks; one with no progress since the last
//   backs off, and three in a row show the gap and fall back to the idle backoff (`#behind`). At each opening after the first
//   (m8-3's task review) every panel is made to list again, since a notice may have been lost on the way: the session's
//   task list (`fs.tasksChanged`), its subagents (`fs.subagents` read, said as `fs.subagentsChanged` unless a newer part
//   came first), its workflow runs (`fs.workflowChanged` naming no run, `runId: ''`: the list as a whole) and, for the
//   side questions, which have no change event of their own, `remote.reopened`.
// - An event that doesn't read (P5 O7 M8, "What draws Working…") is a gap at its place, never a silent drop: the
//   session's status and record are read again (`session.status`, `session.get`) and folded in, so a turn a dropped
//   `turn.ended` left open closes by the machine's word; a status the stream delivers meanwhile stands over the re-read.
// - `remote.session` at each change (the link's state and caps included), said once per change.
// - RW4 (docs/doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md): what the app knows of the session's view, and
//   every wait before something is asked again, is the machine's owner's (../machines/remote/owner.ts); `remote.view`
//   tells each move. A machine that says when a view is current also says why it ended one (`why`): `not-running` is the
//   idle stream above; its service gone, or an end it gave no reason for, leaves the view last known, its status kept and
//   its controls closed, and is asked again on a backoff of at most STOPPED_RETRY_MS whether or not a record follows. An
//   older machine's `unavailable` says none of this, and stays the idle stream.
// - RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): the view in
//   main. From a machine that listed `rl2.light-opening` the stream is subscribed at once, beside the record's read, and
//   its first state carries the launch as one opening, which is held here (`#held`, a `LightLaunch`) with the app's own
//   rows, and goes on with every event the stream brings, as long as the session is open here. Whatever in a window reads
//   the launch asks for it (`open`, `session.open`) and is told it as `session.opened`, in the order of the session's
//   events; the machine is asked once. Afterwards the windows are told only what they lack (`#take`): the events since
//   where they stand, one by one where that is short, else as an opening `after` that place; a launch whose beginning they
//   have no way to know they missed nothing before is a null opening, on which they ask again. The app's own rows go
//   among those events by their time. An event too large to carry comes back as its head, the stream opened again; one
//   that doesn't read is a gap, told with every opening of the launch. Nothing of it is told past the session's own run
//   there (`not-running`, or its process over and the session another's: its transcript is read) or access taken away.
// - RW5 ("Coming back to a session"): what the last tab leaves is kept (`kept`; ../sessions/kept.ts holds it): the record,
//   the launch with the app's own rows and the cursor, or, of a session its machine doesn't run, the transcript as the
//   windows read it. A record of the session made again with it says the record and gives the launch at once, as last
//   known, and subscribes from the cursor, so what came since follows as for a link that came back; until the machine's
//   mark its view says `kept`, on which no control acts, and no status is told. Another launch, a lost cursor or an end
//   is the null opening above: the windows start over. A window can draw from its own store what main keeps no more
//   (`seen`), which is `kept` all the same.
// - RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): from a machine that listed
//   `rl2.first-answer` that opening is bounded: the newest of the launch, with the witnesses of what is older. The copy
//   held here is as sparse as it came: it is told to a window as such (`first`), never as the whole launch, and what is
//   older is the machine's to give (`session.earlier`), which nothing here keeps. An opening that replaces it has a gap to
//   what the windows hold, so they start over from it. What a rewind or a retraction leaves standing only the machine
//   knows (@shared/graph/takes-back.ts): the copy is let go, and the stream opened anew.
// - A replay (`replay`): the record, the last of each part and `remote.session` said again, for a page that has just
//   subscribed (a reload, a second window); what it said before was said to no one listening.
import { readTolerant } from '@shared/ipc/tolerant';
import { SESSION_OPERATIONS_MAX, type OperationCommand, type OperationEvent, type OperationOutcome } from '@shared/engine/operations';
import { AttentionItemSchema, type AttentionItem } from '@shared/graph/attention';
import { waits } from '@shared/attention/kinds';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import { marked, marksApart, OPENING_MAX_BYTES, spelled, type OpeningEvent } from '@shared/graph/light-event';
import { LightLaunch, type FirstOpening, type LaunchPlace, type Opening, type OpeningText } from '@shared/host/light-launch';
import { OpeningSchema, type LaunchTally, type OpeningAnswer } from '@shared/ipc/schema/session';
import { FIRST_ANSWER_CAPABILITY } from '@shared/graph/light-event';
import { basisOf, samePlaces, type OpeningBasis } from '@shared/graph/opening-basis';
import { HeldMessages } from '@shared/graph/takes-back';
import { beginsAt, firstRows } from '@shared/host/first-rows';
import { sanitiseListId } from '@shared/engine/task-list';
import type { SessionRecord } from '@shared/graph/session';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandName, CommandOutput, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import type { RemoteAnswer, RemoteStreamState, RemoteView } from '@shared/ipc/schema/remote';
import { codecOf } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { LINK_REGISTRY } from '../machines/link-surface';
import type { Cursor } from '../../../apps/org-protocol/src/index.ts';
import { peerLists } from '../machines/remote/capabilities';
import type { RemoteLink, Subscription, SubscriptionSink } from '../machines/remote/link';
import { ownerOf, type Retry, type View } from '../machines/remote/owner';
import { UNREADABLE } from '../machines/remote/subs';
import { controlsOverlay, remoteLinkView, sessionReason } from './remote-outcomes';

export interface RemoteSessionState {
  machine: MachineRef;
  /** The bare appSessionId. */
  app: string;
  /** The last `status` part: an engine-host act's context. Null while not live. */
  status: Record<string, unknown> | null;
  /** `session.get`'s answer, emitted as `session.changed`. */
  record: SessionRecord | null;
  stream: RemoteStreamState;
  /** The current launchId. */
  launch: string | null;
  /** Sends waiting behind the one in flight. */
  sends: number;
  /** Why the stream ended, while it has: `unplaced`, the endpoint's reason, or an end of access (`stop`). */
  ended: string | null;
  /**
   * Board #525: the record read was refused `grade`, its latest answer: the member holds less than View there, or the
   * machine hasn't placed a just-started session (one word for both). Said at once; the ladder asks on, quietly.
   */
  readRefused?: true;
}

export interface RemoteSessionTiming {
  recordRetryMs: readonly number[];
  /** A record read the link couldn't carry is asked again after the first, doubling to the second. */
  idleRetryMs: readonly [number, number];
  /** With no feed carrying the record, an idle stream is tried again on the idle backoff doubling to this. */
  idleProbeMaxMs: number;
  batchMax: number;
}

export interface RemoteSessionDeps {
  machine: MachineRef;
  app: string;
  link: RemoteLink;
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  /** RW6: the status its stream gave; null for one that doesn't read. */
  status?(status: EventPayload<'session.status'>['status'] | null): void;
  timing: RemoteSessionTiming;
  /** The revision a `session.changed` carries: rising across the app's run. */
  revision(): number;
  /** P5 O7 M4: the stream was subscribed (the session is placed): what follows it beside the stream opens now. */
  subscribed?(): void;
  /** Whether the session's checkout feed carries its record now (`recordChanged`): an idle stream waits for it. */
  followed?(): boolean;
  /**
   * P5 O7 M6 fix wave 1: whether the machine's attention feed is the session's attention now. Its items are the machine's
   * whole list (derived errors and every other item), where the stream's are the broker's alone: while the feed follows,
   * the stream keeps its items but says none, so neither overwrites the other.
   */
  attentionFed?(): boolean;
  /** RW4: what that feed's items are worth on this channel (../lane-b/remote-attention.ts's `standing`). */
  attentionStanding?(): 'streams' | 'current' | 'opening' | 'failed';
  /** Fix wave 4: the stream's items changed (said or not): the machine's effective items may be these. */
  attentionChanged?(): void;
  /**
   * Board #525: whether the org rows list the session as another member's. Only then is a `grade` refusal of its record
   * said as `READ_REFUSED`; an owner's (a session this app spawned or resumed included) is the machine not placing it yet.
   */
  othersSession?(): boolean;
  /**
   * P5 O15 M2b: the session's next answer count (`remote.session`'s `answer.n`), kept by the adapter for the session
   * across its records, so it only grows; absent, the record counts from 1.
   */
  nextAnswer?(): number;
  /** RW4: access to the session was taken away, and nothing of it is held here any more: what is held beside it goes too. */
  revoked?(): void;
  /** RW5: what was kept of the session as it was last let go here (`RemoteSession.kept`). */
  kept?: KeptApp | null;
  /** RW5: it was followed here before, so a window may draw what it was given then. */
  seen?: boolean;
  /** RW5: the newest of what an opening leaves light, asked of the machine: sent with the subscription that brings one, and read once a window wants it. */
  recentContent?(): () => Promise<CommandResult<CommandName>>;
  /** RW4: whether a window shows the session now: its subscription and its reads go before the others'. */
  shown?(): boolean;
  log(line: string): void;
}

const events = codecOf(REGISTRY);
const link = codecOf(LINK_REGISTRY);
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Call errors that say nothing about the session: the link or the machine's index couldn't answer now. */
const TRANSIENT = new Set(['offline', 'timeout', 'unavailable']);
/** P5 O7 M8: the words of an operation the machine says it doesn't know (`session.operations`' `unknown`). */
export const LOST_OPERATION = 'the machine lost this operation’s result; check the transcript';
/** m8-3 review (B): a `behind` with no progress since the last backs off from this, doubling to the cap. */
const BEHIND_FIRST_MS = 250;
const BEHIND_MAX_MS = 5_000;
/** RW4: a stream the machine's own trouble ended, with its session placed there, is asked for at least this often. */
const STOPPED_RETRY_MS = 5_000;
/** Reopens in a row with no progress before the stream shows the gap and falls back to the idle backoff. */
const BEHIND_STALLS = 3;
/** Operations remembered past their completion, so a repeat or a late one for a settled op is told apart. */
const OPS_KEPT = 256;
/** RW5: how long a window that asked for the launch waits for the stream's first answer, before it reads the history. */
const OPEN_WAIT_MS = 15_000;
const LIGHT = 'rl2.light-opening';
/** RW5: the newest of a transcript as windows were given it (`session.events`, `session.appEvents`), of a session its machine doesn't run. */
export interface ReadHistory {
  events: CommandOutput<'session.events'> | null;
  app: CommandOutput<'session.appEvents'> | null;
  /** What the machine sent of the first. */
  bytes: number;
}
/**
 * RW5: a session as it was last seen here, once nothing follows it: what a window drew it from, and where its stream
 * stood. Plain data but for `launch`, which is made again from its `opening()`, its other fields and the cursor. It says nothing
 * of what the session does (its status, what waits in it), which only its machine can.
 */
export interface KeptApp {
  record: SessionRecord;
  launch: HeldLaunch | null;
  rows: SessionEvent[];
  cursor: Cursor | null;
  history: ReadHistory | null;
}
/** RW5: the launch as it is held here, with what its opening said of the transcript before it. */
export interface HeldLaunch {
  basis: OpeningBasis;
  launch: LightLaunch;
  before: { earlier?: EventId; olderMessage?: true; olderMessageKnown?: boolean };
  /** RW10 G13: of one held from a place on. The time of the cut stays with the copy across channel changes. */
  messages: HeldMessages | null;
  rowsSince: number | null;
  /** Its process exited: whatever launch comes next follows it with nothing between. */
  over: boolean;
  /** Where events of it stand that this build can't read. */
  gaps: { seq: number; idx?: number }[];
}
/** RW5: an opening as it was read: its events marked, but for those this build can't read (`unread`, the first one's place). */
interface ReadOpening {
  basis: OpeningBasis;
  events: OpeningEvent[];
  after: LaunchPlace | null;
  lightThrough: number | null;
  before: HeldLaunch['before'];
  /** RW10 G13: as the machine sent it, its events marked; null from one that says nothing of its kind. */
  bounded: OpeningAnswer | null;
  unread: { seq: number } | null;
}
const OpeningFrameSchema = OpeningSchema.omit({ events: true });
/** An operation this session heard of: its receipt waiting, its completion said (`late` once more), or settled here. */
type Op = { command: OperationCommand; state: 'waiting' | 'completed' | 'lost'; lateSaid: boolean };

export class RemoteSession {
  readonly state: RemoteSessionState;
  readonly #deps: Omit<RemoteSessionDeps, 'kept' | 'seen'>;
  #running = false;
  /** The current subscription's, or record read's: a callback of an earlier one is ignored. */
  #token: object = {};
  #sub: Subscription | null = null;
  /** The position this session's stream stood at, kept across fresh subscriptions. */
  #cursor: Cursor | null = null;
  #pendingGap: string | null = null; // the launch of a `missing` gap not told yet: its place is the next event's
  /** RW4: the subscription, asked for again. */
  readonly #retry: Retry;
  /** The record, read again. RW8: beside `#retry`, since one wait takes the place of another in a `Retry`: a read of the record waited for never ends the stream's wait. */
  readonly #reads: Retry;
  readonly #view: View;
  #viewSaid = '';
  /** A record said the session runs while the try out was not yet answered: one more try once it ends. */
  #started = false;
  /** The subscriptions refused `grade` in a row with the record had, each subscribed again (`#ended`). */
  #refusedWhileOpening = 0;
  /** RW8: the machine has given the session's checkout feed, so there is something seen of it to take away, whatever its stream gave. */
  #feedGiven = false;
  /** The subscription out has had its `subbed`. */
  #answered = false;
  #batch: SessionEvent[] = [];
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  #waiters = new Set<() => void>();
  #offs: Array<() => void> = [];
  #said = '';
  /** The last queue, catalog (with its launch) and waiting items the stream gave, said again by a replay. */
  #lastParts: { queue?: Record<string, unknown>; catalog?: { launchId: string; catalog: Record<string, unknown> }; items?: AttentionItem[]; tally?: LaunchTally } = {};
  /** P5 O7 M8: the operations heard of, oldest first. */
  #ops = new Map<string, Op>();
  /** m8-3 review (B): where the stream stood at its last `behind`, and the reopens in a row since that made no progress. */
  #behindAt: { at: Cursor | null; stalls: number; fallbackMs: number } | null = null;
  /** m8-3 review: the last workflow run the stream named, said again at a reopening. */
  /** m8-3 review round 2: `subagents` parts the stream delivered, so a reopening's read that answers after one is dropped. */
  #subagentParts = 0;
  /** P5 O7 M8: the `subbed`s heard, each an opening the waiters are asked at. */
  #openings = 0;
  /** M8 review: records the checkout feed delivered, so a gap's re-read that answers after one doesn't roll it back. */
  #records = 0;
  /** P5 O7 M8: status parts the stream delivered, so a re-read that answers after one doesn't replace it. */
  #statuses = 0;
  /** P5 O7 M8: a re-read after a gap is out; `again`: another gap came meanwhile, so one more follows it. */
  #rereading: { token: object; again: boolean } | null = null;
  /** P5 O15 M2b: the stream's latest answer, said with `remote.session`. */
  #answer: RemoteAnswer | null = null;
  /** RW5: the session's run here (`start`): a record's read of an earlier one is not taken. */
  #run: object = {};
  /** RW5: how the subscription made beside the record's read ended before the record came. */
  #endedBefore: { reason: string; why?: string } | null = null;
  #held: HeldLaunch | null = null;
  #rows: SessionEvent[] = [];
  /** RW5: those of them the windows are not told yet, by their time: each goes before the first event told that is newer, or at the stream's mark. */
  #rowsOwed: SessionEvent[] = [];
  /** RW5: a `subbed` that starts over waits for its state, which says whether the launch came with it; `gap`: as `#subscribe` says one. */
  #starting: { gap: boolean } | null = null;
  /** RW5: the machine answered the stream with no opening, or what it opened is another process's by now: `session.events` reads the session. */
  #plain = false;
  /** An older endpoint may send no opening while the successor folds this launch. */
  #retriedEmpty: OpeningBasis | null = null;
  /** RW5: an opening could not be read whole in this run: the stream is asked for none again. */
  #unlit = false;
  /** RW5: where the windows stand: given nothing; at `#held`'s place, or whole before a launch to come; or nobody knows. */
  #windows: 'nothing' | 'here' | 'unsure' = 'nothing';
  readonly #asks = new Set<(told: boolean) => void>();
  /** RW5: the launch as it stood when its run there ended: only to be kept, since its transcript goes on from there. */
  #ran: HeldLaunch | null = null;
  #history: ReadHistory | null = null;
  /** RW5: what is held here is what was kept, and the machine has not vouched for it yet. */
  #returned = false;
  /** RW5: the subscription out has gone on since it was answered, with no pause: a launch that starts now follows the last. */
  #unbroken = false;
  /** RW10 G13: the app's rows older than what an opening has room for, read once for the pages of an older launch. */
  #olderRows: Promise<readonly SessionEvent[] | null> | null = null;
  /** RW5: what was asked with the opening, for the first window that wants it. */
  #recent: (() => Promise<CommandResult<CommandName>>) | null = null;

  constructor({ kept = null, seen = false, ...deps }: RemoteSessionDeps) {
    this.#deps = deps; // without what was kept, which goes with what is made of it
    const first = () => deps.shown?.() === true;
    this.#retry = ownerOf(deps.link).retry({ backoffMs: deps.timing.idleRetryMs, first });
    this.#reads = ownerOf(deps.link).retry({ backoffMs: deps.timing.idleRetryMs, first });
    this.#view = ownerOf(deps.link).view({ session: deps.app, first, changed: () => void (this.#running && this.publish()), held: kept !== null || seen });
    this.state = { machine: deps.machine, app: deps.app, status: null, record: null, stream: 'opening', launch: null, sends: 0, ended: null };
    if (seen || kept !== null) this.comeBack(kept);
  }

  /** The session was let go here before, and is opened again (`start` follows): from what was kept of it, where anything was. */
  comeBack(kept: KeptApp | null): void {
    this.#returned = true;
    this.state.status = null;
    this.#lastParts = {};
    // of a session a send kept followed too, whose own last record and place count for no more than what may be kept
    const { record, launch, rows, cursor, history } = kept ?? { record: null, launch: null, rows: [], cursor: null, history: null };
    this.state.record = record;
    this.state.launch = launch?.basis.launchId ?? null;
    [this.#held, this.#rows, this.#cursor, this.#history] = [launch, rows, cursor, history];
  }

  /** What is worth keeping of the session as it is let go, and about what it weighs; null where nothing of it was read here, or this person may see it no more. */
  kept(): { value: KeptApp; bytes: number } | null {
    this.#flush();
    const { record, ended } = this.state;
    if (record === null || ended !== null || this.#starting !== null) return null;
    const launch = this.#held ?? ((this.#history?.events ?? null) === null ? this.#ran : null); // the transcript goes on from it
    const history = launch === null ? this.#history : null;
    if (launch === null && (history?.events ?? null) === null) return null;
    const value: KeptApp = { record, launch, rows: launch === null ? [] : this.#rows, cursor: launch === null ? null : (this.#sub?.cursor() ?? this.#cursor), history };
    return { value, bytes: (launch?.launch.weight ?? 0) + 2 * JSON.stringify([record, value.rows, history?.app]).length + 2 * (history?.bytes ?? 0) };
  }

  /** The window read the session's transcript: what it was given, or what was kept of it, before the machine says how the session stands. */
  read(part: Partial<ReadHistory>): void {
    if (this.#held === null && !this.#returned) this.#history = { ...(this.#history ?? { events: null, app: null, bytes: 0 }), ...part };
  }
  get keptHistory(): ReadHistory | null {
    return this.#returned ? this.#history : null;
  }

  get link(): RemoteLink {
    return this.#deps.link;
  }

  /** Whether the session is followed: opened, and not let go since. */
  get running(): boolean {
    return this.#running;
  }

  /** RW4: the view as it stands. A session its machine doesn't run is drawn whole from its record and transcript: nothing went. */
  view(): RemoteView {
    const view = this.#returned ? { ...this.#view.state(), kept: true as const } : this.#view.state();
    if (view.state === 'current') return this.#withFeed(view);
    return this.state.stream === 'idle' && view.reason === 'ended' ? { ...view, reason: 'not-running' } : view;
  }

  /**
   * The waiting requests a window draws are the machine's feed's once it was heard: until the feed has caught up on this
   * channel too, the view isn't through, and while the machine can't give it, nobody knows what waits.
   */
  #withFeed(view: RemoteView): RemoteView {
    const feed = this.#deps.attentionStanding?.() ?? 'streams';
    if (feed === 'streams') return view;
    if (feed === 'opening') return { ...view, state: 'catching-up' };
    const missing = view.missing.filter((part) => part !== 'pendingItems');
    return { ...view, missing: feed === 'failed' ? [...missing, 'pendingItems'] : missing };
  }

  /** Opens the session: its record, then its stream. A running one is left as it is, unless its stream ended (a retry). */
  start(): void {
    if (this.#running && this.state.stream !== 'ended') return;
    if (this.state.ended === 'removed' && this.link.refusal() !== null) return;
    this.#halt();
    this.#running = true;
    this.#refusedWhileOpening = 0;
    this.state.stream = 'opening';
    this.state.ended = null;
    if (this.#offs.length === 0) this.#offs = [this.link.onState(() => this.#linkMoved()), this.link.onCaps(() => this.publish())];
    this.publish();
    this.#endedBefore = null;
    this.#unlit = false;
    if (this.state.record !== null) {
      if (this.#returned) this.#sayKept();
      return this.#subscribe();
    }
    if (this.#mayOpen()) this.#subscribe(); // RW5: both in one exchange
    void this.#readRecord(0, this.#run);
  }

  /** RW5: the record as it was kept, told and asked for again: what it says of the session may have changed. */
  #sayKept(): void {
    this.#named();
    this.#deps.emit(this.state.machine, 'session.changed', { record: this.state.record!, cause: 'live', revision: this.#deps.revision() });
    const [run, records] = [this.#run, this.#records];
    void this.link.call('session.get', { appSessionId: this.state.app }, { first: () => this.#deps.shown?.() === true }).then((answer) => {
      if (this.#run !== run || !this.#running || this.#records !== records || !answer.ok) return; // refused: the stream says so
      const read = link.readCommandOutput('session.get', answer.output);
      if (read.ok && read.value !== null) this.recordChanged(read.value as SessionRecord);
    });
  }

  /**
   * Closes the stream quietly (the tab let it go); with `ended`, as access taken away: by the machine (`removed`, `grade`)
   * or by this Mac (`closed`: signed out, the machine gone from the roster). Then nothing of the session is kept, whatever
   * is still on its way is dropped, and the windows are told so. `given`: the machine had given it, though no stream did.
   */
  stop(ended?: string, given = false): void {
    this.#running = false;
    this.#halt();
    for (const off of this.#offs.splice(0)) off();
    this.#letGo(ended === undefined);
    if (ended === undefined) return;
    this.#view.revoke(given);
    this.#feedGiven = false;
    Object.assign(this.state, { stream: 'ended', ended, status: null, record: null, launch: null });
    delete this.state.readRefused;
    this.#lastParts = {};
    this.#cursor = null;
    this.publish(true);
    this.#deps.revoked?.();
  }

  /** The session is let go for good (its lane is): nothing is held for it. */
  release(): void {
    this.stop();
    this.#view.close();
    this.#deps.emit(this.state.machine, 'remote.view', { appSessionId: this.state.app as EventPayload<'remote.view'>['appSessionId'], view: null });
  }

  /** The session's checkout feed is given: its record follows. */
  fed(): void {
    this.#feedGiven = true;
    this.kick();
  }

  /** Subscribes at once if the stream waits to be subscribed again (a resume this app asked for completed). */
  kick(): void {
    if (!this.#running || this.#sub !== null || this.state.record === null || this.state.stream === 'ended') return;
    this.#retry.stop();
    this.#retry.reset();
    this.#subscribe();
  }

  /**
   * The session's record as the machine changed it (its checkout feed): told, and an idle stream subscribed again at once
   * when it says the session runs (its holder `self`) or names another engine session.
   */
  recordChanged(record: SessionRecord): void {
    if (!this.#running) return;
    const before = this.state.record;
    this.#records += 1;
    this.state.record = record;
    this.#named();
    this.#yield();
    this.#deps.emit(this.state.machine, 'session.changed', { record, cause: 'live', revision: this.#deps.revision() });
    if (record.holder.kind !== 'self' && record.engineSessionId === before?.engineSessionId) return;
    if (this.#sub !== null && !this.#answered) this.#started = true; // a try out, unanswered: kept for its end
    else if (this.state.stream === 'idle' || this.state.stream === 'paused') this.kick();
  }

  /** RW4: the machine names the session by its engine session too (its question sheet, its terminal): what bars one bars both. */
  #named(): void {
    const engine = this.state.record?.engineSessionId;
    if (engine != null) ownerOf(this.link).alias(engine, this.state.app);
  }

  /**
   * RW4: the machine refused the session's checkout feed `grade`, which it had given before. With a stream out, the stream
   * says whether the person's access is gone; an idle session has none, so its record is asked for, on the record read's
   * steps (the machine refuses for a moment after its own restart too). Any other's stream says it, tried again by itself.
   */
  async doubt(attempt = 0): Promise<void> {
    if (!this.#running || this.#sub !== null || this.state.stream !== 'idle') return;
    const token = this.#token;
    const answer = await this.link.call('session.get', { appSessionId: this.state.app });
    if (!this.#running || this.#token !== token || this.#sub !== null) return;
    if (answer.ok || answer.error.code !== 'grade') return this.unfollowed();
    const { recordRetryMs } = this.#deps.timing;
    if (attempt >= recordRetryMs.length) return this.stop('grade', true);
    this.#reads.after(recordRetryMs[attempt], () => void this.doubt(attempt + 1));
  }

  /** The record no longer follows (the feed ended for good, not as a stop): a stream waiting on it tries on the backoff. */
  unfollowed(): void {
    if (!this.#running || this.state.stream !== 'idle' || this.#sub !== null || this.#retry.waiting) return;
    this.#later(() => this.#subscribe(), this.#deps.timing.idleProbeMaxMs);
  }

  /**
   * The context an engine-host act is sealed with: the launch and its engine session while its process is `ready`, else
   * null. The engine host keeps a row for a launch that ended (a crash, a stop, a budget or idle release: `exited`, both
   * ids still set) and the stream goes on publishing it, so the ids alone don't say the launch takes acts.
   */
  context(): { launchId: string; engineSessionId: string } | null {
    const status = this.state.status;
    if (status?.process !== 'ready') return null;
    return typeof status.launchId === 'string' && typeof status.engineSessionId === 'string' ? { launchId: status.launchId, engineSessionId: status.engineSessionId } : null;
  }

  /** RW1's delayed controls: the open turn's id on the status the stream last delivered, or null when none is open. */
  turnId(): string | null {
    const turn = this.state.status?.turn as { id?: unknown } | null | undefined;
    return typeof turn?.id === 'string' ? turn.id : null;
  }

  /**
   * RW8: the turn that `message` opened in `launchId`, once the stream shows it; null at `deadline` (epoch ms), at `stop`,
   * or as soon as another launch is there or this one ended. A turn names first what opened it: one the message joined
   * is another's, and so is one the engine opened itself.
   */
  turnOfMessage(launchId: string, message: string, deadline: number, now: () => number): Promise<string | null> {
    const found = (): string | null => {
      const turn = this.state.status?.turn as { origin?: unknown; userMessageUuids?: unknown } | null | undefined;
      return turn?.origin === 'human' && Array.isArray(turn.userMessageUuids) && turn.userMessageUuids[0] === message ? this.turnId() : null;
    };
    return new Promise((resolve) => {
      const settle = (turn: string | null) => {
        clearTimeout(timer);
        this.#waiters.delete(look);
        resolve(turn);
      };
      const look = () => {
        // the engine host attaching to the launch again reads `starting` or `initializing` for a moment
        const here = this.#running && this.state.status?.launchId === launchId && (this.context() !== null || this.launching());
        if (!here || now() >= deadline) return settle(null); // a busy process's overdue timer lets no late turn in
        const turn = this.context() === null ? null : found();
        if (turn !== null) settle(turn);
      };
      const timer = setTimeout(() => settle(null), Math.max(0, deadline - now()));
      this.#waiters.add(look);
      look();
    });
  }

  /** Whether a launch is on its way to `ready` (`starting`, `initializing`): an act waits for it rather than resuming. */
  launching(): boolean {
    const process = this.state.status?.process;
    return process === 'starting' || process === 'initializing';
  }

  /** The context once the stream delivers one, or null at `deadline` (epoch ms) or at `stop`. */
  whenContext(deadline: number, now: () => number): Promise<{ launchId: string; engineSessionId: string } | null> {
    const ready = this.context();
    if (ready !== null || !this.#running) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const done = () => {
        const context = this.context();
        if (context === null && this.#running && now() < deadline) return;
        clearTimeout(timer);
        this.#waiters.delete(done);
        resolve(context);
      };
      const timer = setTimeout(() => {
        this.#waiters.delete(done);
        resolve(this.context());
      }, Math.max(0, deadline - now()));
      this.#waiters.add(done);
    });
  }

  /** Says again what a page that just subscribed missed: the record, the last of each part, and `remote.session`. */
  replay(): void {
    const app = this.state.app;
    if (this.state.record !== null) this.#deps.emit(this.state.machine, 'session.changed', { record: this.state.record, cause: 'live', revision: this.#deps.revision() });
    if (this.state.status !== null) this.#emit('session.status', { appSessionId: app, status: this.state.status });
    const { queue, catalog, items, tally } = this.#lastParts;
    if (queue !== undefined) this.#emit('session.queue', { ...queue, appSessionId: app });
    if (catalog !== undefined) this.#emit('session.catalogChanged', { appSessionId: app, ...catalog });
    if (items !== undefined && this.#deps.attentionFed?.() !== true) this.#emit('attention.changed', { appSessionId: app, items });
    if (tally !== undefined) this.#emit('session.tally', { appSessionId: app, tally });
    this.publish(true);
  }

  /** The session's task list as the task panel derives it (its status's `taskListId`, else its record's engine session), or null. */
  taskList(): string | null {
    const id = this.state.status !== null ? this.state.status.taskListId : this.state.record?.engineSessionId;
    return typeof id === 'string' ? sanitiseListId(id) : null;
  }

  /** P5 O7 M8: the openings answered so far (each `subbed`): an act made under one names it to `awaitOperation`. */
  openings(): number {
    return this.#openings;
  }

  /**
   * P5 O7 M8: a receipt of this session's operation (the adapter's act answered `{opId}`): its completion is waited for,
   * and asked of the machine at each opening until it comes. One whose completion came first waits for nothing. `since`,
   * the opening its act was made under: a receipt heard after a later opening reconciled (RL4 recovered it once the link
   * resubscribed) missed that opening's ask, so it is asked now.
   */
  awaitOperation(opId: string, command: OperationCommand, since?: number): void {
    if (this.#ops.has(opId)) return;
    this.#remember(opId, { command, state: 'waiting', lateSaid: false });
    if (since !== undefined && since !== this.#openings && this.#answered && this.#sub !== null) void this.#readOperations([opId], this.#token);
  }

  /** P5 O7 M6 fix wave 3: the broker's items the stream last delivered (none before its first part). */
  attentionItems(): AttentionItem[] {
    return this.#lastParts.items ?? [];
  }

  /** P5 O7 M6 fix wave 1: the stream's items said again, once the machine's attention feed stopped following (an endpoint without it). */
  replayAttention(): void {
    const items = this.#lastParts.items;
    if (items !== undefined && this.#deps.attentionFed?.() !== true) this.#emit('attention.changed', { appSessionId: this.state.app, items });
  }

  /** `remote.session` now, if it changed since it was last said (`force`: said whatever). */
  publish(force = false): void {
    const view = remoteLinkView(this.link);
    const known = this.view();
    const payload = {
      address: this.state.app,
      link: view,
      stream: this.state.stream,
      controls: controlsOverlay(this.state, view, this.link.name, known),
      reason: sessionReason(this.state, view, this.link.name, known),
      answer: this.#answer,
    };
    this.#publishView(known, force);
    const text = JSON.stringify(payload);
    if (!force && text === this.#said) return;
    this.#said = text;
    this.#deps.emit(this.state.machine, 'remote.session', payload as EventPayload<'remote.session'>);
  }

  #publishView(view: RemoteView, force: boolean): void {
    const text = JSON.stringify(view);
    if (!force && text === this.#viewSaid) return;
    this.#viewSaid = text;
    this.#deps.emit(this.state.machine, 'remote.view', { appSessionId: this.state.app as EventPayload<'remote.view'>['appSessionId'], view });
  }

  // ---- The record ------------------------------------------------------------------------------------------------------

  async #readRecord(attempt: number, run: object): Promise<void> {
    const { timing } = this.#deps;
    const answer = await this.link.call('session.get', { appSessionId: this.state.app }, { first: () => this.#deps.shown?.() === true });
    if (this.#run !== run || !this.#running) return;
    // board #525: a refusal at the member's grade is said at once; any later answer about the session (never a transient
    // one, which says nothing of it) takes its place
    const refused = !answer.ok && answer.error.code === 'grade';
    if (this.state.readRefused && !refused && (answer.ok || !TRANSIENT.has(answer.error.code))) delete this.state.readRefused;
    if (answer.ok) {
      const read = link.readCommandOutput('session.get', answer.output);
      if (read.ok && read.value !== null) {
        ownerOf(this.link).unbar(this.state.app); // RW4: the machine gives it to this person (again)
        this.#reads.reset();
        this.state.record = read.value as SessionRecord;
        this.#named();
        this.#yield();
        this.#deps.emit(this.state.machine, 'session.changed', { record: this.state.record, cause: 'live', revision: this.#deps.revision() });
        const before = this.#endedBefore;
        this.#endedBefore = null;
        if (this.#sub !== null || before !== null) this.#deps.subscribed?.(); // RW5: made beside this read, ended since or not
        if (before !== null && before.reason !== 'grade') this.#ended(before.reason, before.why);
        else if (this.#sub === null) this.#subscribe();
        this.publish();
        return;
      }
      if (!read.ok) this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: session.get answered a record that doesn't read: ${read.error.message}`);
    } else if (answer.error.code === 'removed' || answer.error.code === 'closed') {
      return this.stop(answer.error.code);
    } else if (TRANSIENT.has(answer.error.code)) {
      return this.#reads.later(() => void (this.#running && this.#readRecord(attempt, run)));
    } else if (refused && !this.state.readRefused && this.#deps.othersSession?.() === true) {
      this.state.readRefused = true;
      this.publish();
    }
    if (attempt >= timing.recordRetryMs.length) {
      if (refused && this.#view.state().state !== 'unknown') return this.stop('grade', true); // RW5: its stream had given it, and it is the person's no more
      this.#halt();
      this.#letGo(true);
      this.#cursor = null;
      Object.assign(this.state, { stream: 'ended', ended: 'unplaced', status: null, launch: null });
      return this.publish();
    }
    this.#reads.after(timing.recordRetryMs[attempt], () => void this.#readRecord(attempt + 1, run));
  }

  // ---- The stream ------------------------------------------------------------------------------------------------------

  #subscribe(): void {
    const token = {};
    this.#token = token;
    this.#answered = false;
    this.#starting = null;
    this.#plain = false;
    this.#unbroken = false;
    if (this.#held === null && !this.#unlit && peerLists(this.link, LIGHT)) this.#cursor = null; // RW5: with no launch held, all of it is asked for
    const mine = () => this.#token === token && this.#running;
    let first = true; // this subscription's first `subbed`
    const carried = this.#cursor !== null;
    const starts = (mode: 'replay' | 'snapshot' | 'missing', gap: boolean, epoch: string) => {
      // A `missing` stream goes on from what the machine still has of the launch: the hole ends at the first event it
      // delivers, so its gap is told there, with that place
      if (gap && mode === 'missing') {
        this.state.stream = 'gap';
        this.#pendingGap = epoch;
      } else if (gap) this.#gap(epoch);
      else this.state.stream = 'live';
      this.#answeredWith(mode);
    };
    const sink: SubscriptionSink = {
      subbed: (mode, at) => {
        if (!mine()) return;
        this.#flush();
        const gap = first ? mode === 'missing' && carried : mode !== 'replay';
        first = false;
        this.#started = false;
        this.#answered = true;
        this.#retry.reset();
        this.#refusedWhileOpening = 0;
        this.state.launch = at.epoch;
        this.#ran = null;
        if (mode === 'replay') this.#retriedEmpty = null;
        if (this.#returned && mode === 'replay' && !this.#view.state().verifies) this.#returned = false;
        this.#tellPendingGap();
        this.#starting = null;
        if (mode === 'snapshot' && !this.#unlit && peerLists(this.link, LIGHT)) this.#starting = { gap }; // RW5: its state says how it starts
        else {
          if (mode !== 'replay') this.#withoutOpening();
          starts(mode, gap, at.epoch);
        }
        this.publish();
        this.#openings += 1;
        this.#askOperations(token);
        if (this.#openings > 1) this.#relist(token);
      },
      snapshot: (at, value) => {
        if (!mine()) return;
        this.#flush();
        const starting = this.#starting;
        this.#starting = null;
        const opening = starting === null || !isObject(value) ? null : this.#readOpening(value.opening);
        if (starting !== null && opening === null) {
          if (this.#retryEmpty(at.epoch)) return;
          this.#withoutOpening();
          starts('snapshot', starting.gap, at.epoch);
        }
        if (!this.#view.state().verifies) this.#returned = false; // no mark will say so: what it sends stands, as ever
        this.#parts(at.epoch, value, opening);
        if (opening !== null) {
          this.#retriedEmpty = null;
          this.state.stream = 'live';
          this.#answeredWith(this.#take(opening) ? 'replay' : 'snapshot');
        }
        if (this.state.stream === 'gap' || this.state.stream === 'opening' || this.state.stream === 'idle') this.state.stream = 'live';
        this.#unbroken = true;
        this.publish();
        for (const waiter of [...this.#waiters]) waiter();
      },
      event: (at, body) => {
        if (!mine()) return;
        const place = { seq: at.seq, ...(at.idx !== undefined && { idx: at.idx }) };
        if (this.#pendingGap !== null) this.#tellPendingGap(at.epoch === this.#pendingGap ? place : undefined);
        if (isObject(body) && body.omitted !== undefined) {
          this.#flush();
          if (this.#held !== null) return this.#reopen(); // RW5: it comes back as its head
          this.#gap(at.epoch, place);
          this.publish();
          return;
        }
        const read = readTolerant(SessionEventSchema, body);
        if (!read.ok) {
          this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: an event at ${at.epoch}:${at.seq}:${at.idx ?? ''} doesn't read; a gap there, the status and record read again`);
          this.#flush();
          this.#held?.gaps.push(place);
          this.#gap(at.epoch, place);
          this.publish();
          this.#readAgain(token);
          return;
        }
        this.#batch.push(read.value);
        if (this.#batch.length >= this.#deps.timing.batchMax) this.#flush();
        else this.#flushTimer ??= setTimeout(() => this.#flush(), 0);
      },
      paused: () => {
        if (!mine()) return;
        this.#flush();
        this.#unbroken = false;
        this.state.stream = 'paused';
        this.publish();
      },
      resumed: () => {
        if (!mine()) return;
        this.state.stream = 'live';
        this.publish();
      },
      ready: () => {
        if (!mine()) return;
        this.#flush();
        this.#sayRows();
        this.#unbroken = true;
        this.#returned = false;
        this.#history = null;
        if (this.state.stream === 'paused') this.state.stream = 'live'; // its service answers again
        this.publish();
      },
      ended: (reason, why) => {
        if (!mine()) return;
        this.#flush();
        this.#sayRows();
        this.#tellPendingGap();
        this.#cursor = this.#sub?.cursor() ?? this.#cursor;
        this.#sub = null;
        if (this.#held === null) this.#recent = null;
        this.#token = {}; // m8-3 review: a read made for this subscription (a gap's re-read, an operations ask) is not taken after its end
        this.#ended(reason, why);
      },
    };
    this.#sub = this.#view.subscribe({ session: { lane: 'B', id: this.state.app }, view: 'full', cursor: this.#cursor, ...(this.#unlit ? {} : { light: true as const, first: true as const, build: this.#held?.basis.build ?? null }) }, sink);
    // RW10 G13: from one that bounds its openings it is read once what comes first is painted
    if (this.#held === null && this.#cursor === null && this.#mayOpen() && !peerLists(this.link, FIRST_ANSWER_CAPABILITY)) this.#recent = this.#deps.recentContent?.() ?? null; // of this opening, whatever became of the last
    if (this.state.record !== null) this.#deps.subscribed?.();
  }

  // ---- RW5: the launch, held here ----------------------------------------------------------------------------------------

  /**
   * A window's ask for the launch (`session.open`): told as `session.opened`, from what is held here or once the stream
   * brings it. False where there is none to tell, and the window reads the history as from an older machine.
   */
  open(): Promise<boolean> {
    if (!this.#running) return Promise.resolve(false);
    this.#flush(); // a take-back in the last live batch can invalidate the copy before this ask
    if (this.#held !== null) return Promise.resolve(this.#tell());
    if (this.keptHistory !== null) return Promise.resolve(this.#refuse()); // which the window reads next
    if (this.state.stream === 'idle' || this.state.stream === 'ended' || this.#plain || this.link.state() === 'down' || !this.#mayOpen()) return Promise.resolve(this.#refuse());
    if (this.#sub !== null && this.#answered && this.#starting === null) this.#reopen(); // its stream goes on from an older machine's days, with no launch held
    return new Promise((resolve) => {
      const answer = (told: boolean) => {
        clearTimeout(timer);
        this.#asks.delete(answer);
        resolve(told);
      };
      const timer = setTimeout(() => answer(this.#refuse()), OPEN_WAIT_MS);
      this.#asks.add(answer);
    });
  }

  /** The newest of what the opening left light, as it was asked with it; null where that was not, or is given already. */
  recent(): Promise<CommandResult<CommandName>> | null {
    const asked = this.#recent;
    this.#recent = null;
    return asked?.() ?? null;
  }

  /** RW10 G13: the app's own rows as the machine has them now, for a page of an older launch. */
  olderRows(read: () => Promise<readonly SessionEvent[] | null>): Promise<readonly SessionEvent[] | null> {
    this.#olderRows ??= read().catch(() => null);
    const asked = this.#olderRows;
    return asked.then((rows) => {
      if (rows === null && this.#olderRows === asked) this.#olderRows = null;
      const known = new Set(rows?.map((row) => row.id));
      return rows === null ? null : [...rows, ...this.#rows.filter((row) => !known.has(row.id))];
    });
  }

  /** Whether the machine may answer with an opening: it listed that it does, or no channel says yet what it lists. */
  #mayOpen(): boolean {
    return !this.#unlit && (this.link.peerCapabilities() === null || peerLists(this.link, LIGHT));
  }

  #linkMoved(): void {
    if (!this.#mayOpen()) this.#answerAsks(() => this.#refuse());
    this.publish();
  }

  /** A window read the session's history with no tab of it here yet, or before it asked for the launch: what it stands at is not known here. */
  readElsewhere(): void {
    if (this.#windows === 'nothing') this.#windows = 'unsure';
  }

  /** A negative read can retire only the copy it was issued against, even across a
   * resubscription or a replacement with the very same launch and build. */
  lossOf(asked?: OpeningBasis): () => void {
    const basis = this.#held?.basis;
    const token = this.#token;
    return () => {
      if (!this.#running || this.#token !== token || !basis || this.#held?.basis !== basis || (asked && !samePlaces(basis, asked))) return;
      this.#held = null;
      this.#windows = 'unsure';
      if (this.#sub !== null) this.#reopen();
    };
  }

  #tell(): boolean {
    this.#flush();
    if (this.#held === null) return this.#refuse(); // what was on its way ended it (`#yield`)
    const { basis: { launchId, build }, launch, before, gaps } = this.#held;
    const text = build === null ? launch.text() : launch.first();
    if ('text' in text && text.bytes > OPENING_MAX_BYTES) return this.#refuse(); // it grew past what one carries: read as before
    if (this.#windows !== 'here') this.#rowsOwed = []; // the opening has them
    for (const at of gaps) this.#sayGap(launchId, at); // before it, so who asked places each in it
    const rows = 'kind' in text ? firstRows(this.#rows, beginsAt(text)) : this.#rows;
    this.#sayOpened(launchId, text, { ...before, ...(build !== null && { build }) }, rows, this.#returned);
    if (gaps.length > 0 && this.state.status !== null) this.#emit('session.status', { appSessionId: this.state.app, status: this.state.status }); // what of it runs, whatever the gap took
    this.#windows = 'here';
    return true;
  }

  /** The window reads the session's history instead: that of one its machine doesn't run is whole, up to its next launch. */
  #refuse(): false {
    this.#windows = this.state.stream === 'idle' ? 'here' : 'unsure';
    return false;
  }

  #answerAsks(tell: () => boolean): void {
    if (this.#asks.size === 0) return;
    const told = tell();
    for (const answer of [...this.#asks]) answer(told);
  }

  #sayOpened(launchId: string, { lastSeq, lastIdx, lightThrough, bytes, ...told }: Opening | OpeningText | FirstOpening, more: HeldLaunch['before'] & { after?: LaunchPlace; build?: string }, rows: SessionEvent[], lastKnown = false): void {
    void bytes; // no part of what is told
    this.#deps.emit(this.state.machine, 'session.opened', { appSessionId: this.state.app as EventPayload<'session.opened'>['appSessionId'], opening: { launchId, ...more, ...told, ...('text' in told ? { events: [], light: [] } : marksApart(told.events)), lastSeq, lastIdx, lightThrough }, rows, ...(lastKnown && { lastKnown }) });
  }

  #sayAskAgain(): void {
    this.#deps.emit(this.state.machine, 'session.opened', { appSessionId: this.state.app as EventPayload<'session.opened'>['appSessionId'], opening: null, rows: [] });
  }

  /** An opening the stream brought: held, and what of it the windows lack told. False when they have to ask again. */
  #take({ basis, events: opened, after, lightThrough, before, bounded, unread }: ReadOpening): boolean {
    const held = this.#held;
    const { launchId, build } = basis;
    const since = held?.basis.launchId === launchId ? held.launch.place : null;
    if (after !== null && !samePlaces(held?.basis ?? null, basis)) {
      this.#held = null;
      this.#windows = 'unsure';
      this.#reopen(); // what it goes on from is not held
      return false;
    }
    // RW10 G13: what replaces the launch as it was held has a gap to it, or is of another build's places
    const replaces = after === null && (bounded?.kind === 'first' || (since !== null && (build !== null || held!.basis.build !== null)));
    if (after === null) {
      this.#olderRows = null; // a replacement, even when the state read itself missed the rows
      const launch = bounded ? LightLaunch.of(bounded) : new LightLaunch();
      if (!bounded) launch.push(opened, lightThrough);
      const messages = bounded?.from ? new HeldMessages(bounded.from, opened) : null;
      this.#held = { basis, launch, messages, rowsSince: bounded ? beginsAt(bounded) : null, before, over: opened.some((event) => event.kind === 'process.exited'), gaps: [] };
    }
    const copy = this.#held!;
    const here = this.#windows === 'here';
    if (after !== null) this.#append(copy, opened, lightThrough);
    if (unread !== null) copy.gaps.push(unread);
    this.#plain = false;
    this.#history = null;
    if (this.#yield(true)) return false;
    let follows = true;
    if (here && !replaces && (since !== null || held === null || (held.over && this.#unbroken))) {
      if (unread !== null) this.#sayGap(launchId, unread);
      this.#tellSince(copy, since);
    } else if (this.#windows !== 'nothing') {
      this.#sayAskAgain();
      this.#windows = 'nothing';
      this.#rowsOwed = [];
      follows = false;
    }
    if (this.#held === null) return false; // a take-back: only a new copy may answer the asks
    this.#answerAsks(() => this.#tell());
    if (unread !== null) this.#readAgain(this.#token);
    return follows;
  }

  #tellSince({ basis: { launchId, build }, launch }: HeldLaunch, since: LaunchPlace | null): void {
    const opening = launch.opening(since);
    const { events: told, light } = marksApart(opening.events);
    if (light.length > 0) return this.#sayOpened(launchId, opening, { after: since ?? { seq: 0, idx: -1 }, ...(build !== null && { build, kind: 'after' as const }) }, this.#rowsOwed.splice(0)); // placed among its events there
    this.#sayBatches(this.#withRows(told));
  }

  #spelled(raw: Record<string, unknown>): Record<string, unknown> | null {
    try {
      return spelled(raw);
    } catch {
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: an opening's text doesn't read`);
      return null;
    }
  }

  #readOpening(raw: unknown): ReadOpening | null {
    if (!isObject(raw)) return null;
    const opening = this.#spelled(raw);
    if (opening === null || !Array.isArray(opening.events)) return null;
    const { events: all, ...rest } = opening;
    const frame = readTolerant(OpeningFrameSchema, rest);
    if (!frame.ok) {
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: an opening doesn't read: ${frame.error.message}`);
      return null;
    }
    let unread: ReadOpening['unread'] = null;
    const read = (all as unknown[]).map((event) => {
      const one = readTolerant(SessionEventSchema, event);
      if (one.ok) return one.value;
      const seq = (event as { seq?: unknown } | null)?.seq;
      unread ??= { seq: typeof seq === 'number' && Number.isSafeInteger(seq) ? seq : frame.value.lastSeq };
      return null;
    });
    if (unread !== null) this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: an opening holds events that don't read, the first at ${JSON.stringify(unread)}; a gap there`);
    const { light, lightThrough, after, earlier, olderMessage, olderMessageKnown } = frame.value;
    const events = marked(read as SessionEvent[], light.filter(({ at }) => read[at] != null)).filter((event) => event !== null);
    return {
      basis: basisOf(this.state.app, frame.value),
      events,
      after: after ?? null,
      lightThrough,
      before: { ...(earlier !== undefined && { earlier: earlier as EventId }), ...(olderMessage === true && { olderMessage }), ...(olderMessageKnown !== undefined && { olderMessageKnown }) },
      bounded: frame.value.kind === undefined ? null : { ...frame.value, ...marksApart(events) },
      unread,
    };
  }

  /** The app's own rows, whole; the new ones go to the windows as this Mac's do, as a batch: at once, or among what the stream catches up on. */
  #readRows(raw: unknown[], replacement: boolean): void {
    // Only a suffix came with this state. Even an identical suffix says nothing about
    // what was written while disconnected before the cut.
    this.#olderRows = null;
    // The endpoint of a new channel has the cursor, but not the original opening's time. Don't turn history into live rows.
    const since = replacement ? null : this.#held?.rowsSince;
    const rows = raw.flatMap((event) => {
      const read = readTolerant(SessionEventSchema, event);
      return read.ok && (since == null || Date.parse(read.value.at) >= since) ? [read.value] : [];
    });
    const known = new Set(this.#rows.map((event) => event.id));
    this.#rows = rows;
    if (replacement || this.#windows === 'nothing') return;
    this.#rowsOwed = [...this.#rowsOwed, ...rows.filter((event) => !known.has(event.id))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (this.#view.state().state === 'current') this.#sayRows();
  }

  #sayRows(): void {
    this.#sayBatches(this.#rowsOwed.splice(0));
  }

  /** `events` as they are told: each row owed that is older than one of them before it. */
  #withRows(events: SessionEvent[]): SessionEvent[] {
    if (this.#rowsOwed.length === 0) return events;
    return events.flatMap((event) => {
      const newer = this.#rowsOwed.findIndex((row) => Date.parse(row.at) >= Date.parse(event.at));
      return [...this.#rowsOwed.splice(0, newer < 0 ? this.#rowsOwed.length : newer), event];
    });
  }

  /**
   * Another process holds the session and the launch held here is over: what comes next is that one's to write, so the
   * transcript is read, and the machine gives that launch no more. Whether it was so. The windows start over at the
   * record they are told; where the end came after it (`late`), they may have asked in between, and are told here.
   */
  #yield(late = false): boolean {
    const holder = this.state.record?.holder.kind;
    if (this.#held?.over !== true || (holder !== 'terminal' && holder !== 'background_job')) return false;
    this.#held = null;
    this.#plain = true;
    if (late && this.#windows !== 'nothing') this.#sayAskAgain();
    this.#windows = 'unsure';
    this.#answerAsks(() => this.#refuse());
    return true;
  }

  /** The first snapshot without an opening on the same launch may just have
   * raced adoption. Drop that subscription before its journal starts arriving;
   * ask again once from *our* place, not the empty snapshot's new cursor. */
  #retryEmpty(epoch: string): boolean {
    const held = this.#held;
    if (held?.basis.build == null || held.basis.launchId !== epoch || !peerLists(this.link, FIRST_ANSWER_CAPABILITY)) return false;
    if (this.#retriedEmpty === held.basis) {
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: first answer still missing on resubscription; falling back to the journal`);
      return false;
    }
    this.#retriedEmpty = held.basis;
    this.#token = {};
    this.#sub?.close();
    this.#sub = null;
    this.#cursor = { epoch, ...held.launch.place };
    this.state.stream = 'paused';
    this.publish();
    this.#retry.after(1000, () => void (this.#running && this.#sub === null && this.#subscribe()));
    return true;
  }

  /** The stream starts over with no opening: an older engine host's, whose launch the windows read. */
  #withoutOpening(): void {
    this.#plain = true;
    this.#retriedEmpty = null;
    this.#recent = null;
    // Even a window already on the journal fallback can be showing a previous
    // build's events at these places. A snapshot without an opening proves no join.
    this.#history = null;
    if (this.#windows !== 'nothing') {
      this.#sayAskAgain();
      this.#windows = 'unsure';
    }
    this.#held = null;
    this.#answerAsks(() => this.#refuse());
  }

  /** The stream opened anew, all of its launch asked for. */
  #reopen(): void {
    this.#token = {};
    this.#sub?.close();
    this.#sub = null;
    this.#cursor = null;
    this.#subscribe();
  }

  /** Nothing of the launch is held any more; `quiet`: the windows may still draw what they were told. */
  #letGo(quiet: boolean): void {
    this.#held = null;
    this.#rows = [];
    this.#rowsOwed = [];
    this.#recent = null;
    this.#ran = this.#history = null;
    this.#olderRows = null;
    this.#returned = false;
    this.#starting = null;
    this.#retriedEmpty = null;
    this.#windows = quiet && this.#windows !== 'nothing' ? 'unsure' : 'nothing';
    for (const answer of [...this.#asks]) answer(false);
  }

  /** A subscription's end, its subscription already let go: stopped, opened again, idle or ended as the reason says. */
  #ended(reason: string, why?: string): void {
    if (reason === 'removed' || reason === 'closed') return this.stop(reason);
    if (this.state.record === null) {
      // RW5: made beside the record's read, whose answer says whether the person may see the session, and what this end was
      this.#endedBefore = { reason, ...(why !== undefined && { why }) };
      return;
    }
    // P5 O7 M8: the machine ended it past its notices' bound; the session runs on, so it is opened again from where
    // it stood, and that opening asks for the completions it missed
    if (reason === 'behind') return this.#behind();
    if (reason === UNREADABLE) { // RW5: read as before openings
      this.#unlit = true;
      this.#withoutOpening();
      return this.#subscribe();
    }
    // A subscription refused `grade` though the machine gave the record a moment before (the same `view`): its endpoint
    // holds a session closed to every reader while it can't yet decide on sminos's first record of it
    // (src/endpoint/rl10/members.ts, `#firstSight`), which a session just started there meets. Subscribed again on the
    // record read's steps, quietly; once they are spent, or where one had been granted, the person's access is gone.
    const { recordRetryMs } = this.#deps.timing;
    if (reason === 'grade') {
      if (this.#view.state().reason === 'removed' || this.state.record === null || this.#refusedWhileOpening >= recordRetryMs.length) return this.stop(reason, this.#feedGiven);
      const delay = recordRetryMs[this.#refusedWhileOpening];
      this.#refusedWhileOpening += 1;
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: its subscription refused grade with its record had; subscribed again in ${delay} ms`);
      return this.#retry.after(delay, () => void (this.#running && this.#sub === null && this.#subscribe()));
    }
    // RW4: the machine says when it runs no such session (`not-running`): any other end of a placed one is its own
    // trouble, or one it gave no reason for, so what is drawn stays, no longer vouched for
    if (reason === 'unavailable' && this.#view.state().verifies && why !== 'not-running') {
      this.state.stream = 'paused';
      this.publish();
      return this.#later(() => this.#subscribe(), STOPPED_RETRY_MS);
    }
    this.state.status = null;
    this.#ran = this.#held; // RW5: the launch is over with its run there; what follows it is its transcript's to say
    this.#held = this.#recent = null;
    if (this.#returned && this.#windows !== 'nothing') this.#sayAskAgain(); // what was kept is not where that stands now
    if (reason !== 'unavailable') {
      this.state.stream = 'ended';
      this.state.ended = reason;
      this.#endAnswered('ended');
      this.publish();
      return this.#answerAsks(() => this.#refuse());
    }
    this.state.stream = 'idle';
    this.#returned = false;
    this.#endAnswered('unavailable');
    this.publish();
    this.#answerAsks(() => this.#refuse());
    if (this.#started) {
      this.#started = false;
      return this.#subscribe();
    }
    if (!this.#deps.followed?.()) this.#later(() => this.#subscribe(), this.#deps.timing.idleProbeMaxMs);
  }

  /** The replace-whole parts of a snapshot, the status first. */
  #parts(launchId: string, value: unknown, opening: ReadOpening | null = null): void {
    if (!isObject(value)) return;
    const app = this.state.app;
    if (value.status !== undefined) this.#statuses += 1;
    if (isObject(value.status)) {
      this.state.status = value.status;
      if (typeof value.status.launchId === 'string') this.state.launch = value.status.launchId;
      const read = this.#emit('session.status', { appSessionId: app, status: value.status });
      this.#deps.status?.(read?.status ?? null);
    } else if (value.status !== undefined) this.#deps.status?.(null);
    if (isObject(value.queue)) {
      this.#lastParts.queue = value.queue;
      this.#emit('session.queue', { ...value.queue, appSessionId: app });
    }
    if (isObject(value.catalog)) {
      this.#lastParts.catalog = { launchId, catalog: value.catalog };
      this.#emit('session.catalogChanged', { appSessionId: app, launchId, catalog: value.catalog });
    }
    if (Array.isArray(value.pendingItems)) {
      const items: AttentionItem[] = [];
      for (const raw of value.pendingItems) {
        const read = readTolerant(AttentionItemSchema, raw);
        if (read.ok && waits(read.value)) items.push(read.value); // UC-1: a machine on an older build still sends delivered items
      }
      this.#lastParts.items = items;
      if (this.#deps.attentionFed?.() !== true) this.#emit('attention.changed', { appSessionId: app, items });
      this.#deps.attentionChanged?.();
    }
    if (Array.isArray(value.rows)) this.#readRows(value.rows, opening?.after === null && (opening.bounded !== null || this.#held?.basis.build != null));
    if (value.tally !== undefined) { // RW10 G13
      delete this.#lastParts.tally;
      if (value.tally !== null) this.#lastParts.tally = this.#emit('session.tally', { appSessionId: app, tally: value.tally })?.tally;
    }
    // P5 O7 M8: the notices; `side` is its completion's `operation` already (the header)
    if (isObject(value.operation)) this.#operation(value.operation);
    if (isObject(value.subagents)) {
      this.#subagentParts += 1;
      this.#emit('fs.subagentsChanged', { appSessionId: app, agents: value.subagents.agents });
    }
    if (isObject(value.workflow)) this.#emit('fs.workflowChanged', { appSessionId: app, runId: value.workflow.runId });
    if (isObject(value.tasks)) this.#emit('fs.tasksChanged', { listId: value.tasks.listId });
  }

  // ---- Operations (P5 O7 M8) -------------------------------------------------------------------------------------------

  /**
   * A completion, from the stream or the machine's answer: said once, a late one once more; nothing for an op settled
   * here. A waiter that never saw its first is given the late one the machine kept in its place as its first.
   */
  #operation(raw: Record<string, unknown>): void {
    const read = events.readEventPayload('session.operation', { ...raw, appSessionId: this.state.app });
    if (!read.ok) return this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: session.operation doesn't read; left out`);
    const event = read.value as OperationEvent;
    const op = this.#ops.get(event.opId);
    if (op?.state === 'lost') return this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: ${event.opId} completed after it was settled lost; dropped`);
    if (event.late ? op?.lateSaid === true : op?.state === 'completed') return;
    const first = op === undefined || op.state === 'waiting'; // a late one heard before its receipt is the first this app saw
    this.#remember(event.opId, { command: event.command, state: 'completed', lateSaid: op?.lateSaid === true || event.late });
    this.#deps.emit(this.state.machine, 'session.operation', first && event.late ? { ...event, late: false } : event);
  }

  /** The waiters' opIds asked of the machine, for the subscription `token` is. */
  #askOperations(token: object): void {
    const waiting = [...this.#ops].filter(([, op]) => op.state === 'waiting').map(([opId]) => opId);
    for (let i = 0; i < waiting.length; i += SESSION_OPERATIONS_MAX) void this.#readOperations(waiting.slice(i, i + SESSION_OPERATIONS_MAX), token);
  }

  async #readOperations(opIds: string[], token: object): Promise<void> {
    const answer = await this.link.call('session.operations', { appSessionId: this.state.app, opIds });
    if (this.#token !== token || !this.#running) return; // the next opening asks again
    const read = answer.ok ? link.readCommandOutput('session.operations', answer.output) : null;
    if (read === null || !read.ok) return this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: session.operations ${answer.ok ? 'answered what doesn’t read' : `failed (${answer.error.code})`}; asked again at the next opening`);
    for (const outcome of (read.value as { outcomes: OperationOutcome[] }).outcomes) {
      if ('event' in outcome) this.#operation(outcome.event);
      else if ('unknown' in outcome) this.#lose(outcome.opId);
    }
  }

  /** A waiter the machine doesn't know: settled as failed, and anything heard of it later dropped. */
  #lose(opId: string): void {
    const op = this.#ops.get(opId);
    if (op?.state !== 'waiting') return;
    this.#remember(opId, { ...op, state: 'lost' });
    const event: OperationEvent = { appSessionId: this.state.app as OperationEvent['appSessionId'], opId, command: op.command, late: false, outcome: { ok: false, error: { code: 'engine_error', message: LOST_OPERATION, engineCode: null } } };
    this.#deps.emit(this.state.machine, 'session.operation', event);
  }

  /** An op's state, newest last; past OPS_KEPT the oldest settled ones go (a waiting one stays). */
  #remember(opId: string, op: Op): void {
    this.#ops.delete(opId);
    this.#ops.set(opId, op);
    for (const [old, kept] of this.#ops) {
      if (this.#ops.size <= OPS_KEPT) break;
      if (kept.state !== 'waiting') this.#ops.delete(old);
    }
  }

  // ---- `behind` (P5 O7 M8; m8-3's task review, B) --------------------------------------------------------------------

  /**
   * An `ended('behind')`: opened again at once when the cursor moved since the last one; while it stands, after
   * BEHIND_FIRST_MS doubling to BEHIND_MAX_MS; after BEHIND_STALLS reopens in a row with no progress, the stream shows
   * the gap and is tried on a backoff of the idle one's steps, its own, which an opening's `subbed` doesn't reset and only
   * progress does.
   */
  #behind(): void {
    const at = this.#cursor;
    const last = this.#behindAt;
    const moved = last === null || JSON.stringify(last.at) !== JSON.stringify(at);
    const stalls = moved ? 0 : last.stalls + 1;
    // the fallback's own backoff, kept across the openings (a `subbed` resets the idle one) and reset only by progress
    const [firstMs, capMs] = this.#deps.timing.idleRetryMs;
    const fallbackMs = moved ? firstMs : last.fallbackMs;
    this.#behindAt = { at, stalls, fallbackMs: stalls >= BEHIND_STALLS ? Math.min(fallbackMs * 2, capMs) : fallbackMs };
    if (stalls === 0) return this.#subscribe();
    if (stalls >= BEHIND_STALLS) {
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: the stream ended behind ${stalls} times in a row with no progress; tried again in ${fallbackMs} ms`);
      this.state.stream = 'gap';
      this.publish();
    }
    this.#retry.after(stalls >= BEHIND_STALLS ? fallbackMs : Math.min(BEHIND_FIRST_MS * 2 ** (stalls - 1), BEHIND_MAX_MS), () => void (this.#running && this.#subscribe()));
  }

  // ---- The panels across a reopening (m8-3's task review) ------------------------------------------------------------

  /** Every panel made to list again: a notice it lists by may have been lost between the openings. */
  #relist(token: object): void {
    const app = this.state.app;
    const list = this.taskList();
    if (list !== null) this.#emit('fs.tasksChanged', { listId: list });
    this.#emit('remote.reopened', { appSessionId: app });
    // the runs as a whole (no run in particular, `runId: ''`): both of the workflow panels list them again on any change
    this.#emit('fs.workflowChanged', { appSessionId: app, runId: '' });
    void this.#readSubagents(token);
  }

  /** The subagents read and said, unless the stream delivered a `subagents` part while the read was out (it is newer). */
  async #readSubagents(token: object): Promise<void> {
    const parts = this.#subagentParts;
    const answer = await this.link.call('fs.subagents', { appSessionId: this.state.app });
    if (this.#token !== token || !this.#running || this.#subagentParts !== parts) return;
    const read = answer.ok ? link.readCommandOutput('fs.subagents', answer.output) : null;
    if (read?.ok === true) return void this.#emit('fs.subagentsChanged', { appSessionId: this.state.app, agents: (read.value as { agents: unknown }).agents });
    this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: fs.subagents at a reopening ${answer.ok ? 'answered what doesn’t read' : `failed (${answer.error.code})`}; its panel lists at its next change`);
  }

  // ---- An event that doesn't read (P5 O7 M8) --------------------------------------------------------------------------

  /**
   * The status and record read again after a gap; a status part the stream, or a record the checkout feed, delivered
   * meanwhile stands. One read is out at a time per subscription: gaps that come while it is make one more after it,
   * not one each.
   */
  #readAgain(token: object): void {
    if (this.#rereading?.token === token) {
      this.#rereading.again = true;
      return;
    }
    const reading = { token, again: false };
    this.#rereading = reading;
    void this.#reread(token).finally(() => {
      if (this.#rereading !== reading) return;
      this.#rereading = null;
      if (reading.again && this.#token === token && this.#running) this.#readAgain(token);
    });
  }

  async #reread(token: object): Promise<void> {
    const app = this.state.app;
    const statuses = this.#statuses;
    const records = this.#records;
    const [status, record] = await Promise.all([this.link.call('session.status', { appSessionId: app }), this.link.call('session.get', { appSessionId: app })]);
    if (this.#token !== token || !this.#running) return;
    const readStatus = status.ok ? link.readCommandOutput('session.status', status.output) : null;
    if (readStatus?.ok === true && this.#statuses === statuses) {
      this.#flush();
      this.#parts(this.state.launch ?? '', { status: readStatus.value });
      if (this.state.stream === 'gap') this.state.stream = 'live';
      for (const waiter of [...this.#waiters]) waiter();
    } else if (readStatus?.ok !== true) this.#deps.log(`lane B: ${this.link.name}/${app}: the status read again after a gap ${status.ok ? 'doesn’t read' : `failed (${status.error.code})`}`);
    const readRecord = record.ok ? link.readCommandOutput('session.get', record.output) : null;
    if (readRecord?.ok === true && readRecord.value !== null && this.#records === records) {
      this.state.record = readRecord.value as SessionRecord;
      this.#yield();
      this.#deps.emit(this.state.machine, 'session.changed', { record: this.state.record, cause: 'live', revision: this.#deps.revision() });
    }
    this.publish();
  }

  /** A payload read as this build reads it, then emitted for the machine; one that doesn't read is left out, logged. */
  /** The payload as it was told; null for one that doesn't read. */
  #emit<N extends EventName>(name: N, payload: unknown): EventPayload<N> | null {
    const read = events.readEventPayload(name, payload);
    if (!read.ok) {
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: ${name} doesn't read; left out`);
      return null;
    }
    this.#deps.emit(this.state.machine, name, read.value as never);
    return read.value as EventPayload<N>;
  }

  /** P5 O15 M2b: the machine answered the stream (a `subbed`, or an end leaving it idle or ended). */
  #answeredWith(mode: RemoteAnswer['mode']): void {
    this.#answer = { n: this.#deps.nextAnswer?.() ?? (this.#answer?.n ?? 0) + 1, mode };
  }

  /**
   * An end is the stream's answer only while the link is up: an end the link makes itself (its refusal, its close: a
   * `removed` or `closed` end goes to `stop`, which answers nothing) or one made with no channel current (a `busy`
   * refusal while offline) says nothing of what the machine answered, so a page never takes it for the return's.
   */
  #endAnswered(mode: 'ended' | 'unavailable'): void {
    if (this.link.state() === 'up') this.#answeredWith(mode);
  }

  #gap(launchId: string, at?: EventPayload<'remote.gap'>['at']): void {
    this.state.stream = 'gap';
    this.#sayGap(launchId, at);
  }

  #sayGap(launchId: string, at?: EventPayload<'remote.gap'>['at']): void {
    this.#deps.emit(this.state.machine, 'remote.gap', { appSessionId: this.state.app as EventPayload<'remote.gap'>['appSessionId'], launchId, ...(at !== undefined && { at }) });
  }

  /** A `missing` gap still waiting for its place, told now: at `at`, or with none (the stream went on without an event). */
  #tellPendingGap(at?: EventPayload<'remote.gap'>['at']): void {
    const launchId = this.#pendingGap;
    if (launchId === null) return;
    this.#pendingGap = null;
    this.#flush();
    const stream = this.state.stream;
    this.#gap(launchId, at);
    this.state.stream = stream; // the stream's state is the subscription's own by now
  }

  #flush(): void {
    if (this.#flushTimer !== null) clearTimeout(this.#flushTimer);
    this.#flushTimer = null;
    if (this.#batch.length === 0) return;
    const batch = this.#batch;
    this.#batch = [];
    if (this.#held !== null) this.#append(this.#held, batch);
    this.#sayBatches(this.#withRows(batch));
    this.#yield(true);
  }

  /** Live and packed continuations have the same effect on what the copy can answer. */
  #append(held: HeldLaunch, batch: OpeningEvent[], lightThrough: number | null = null): void {
    const { messages, basis: { launchId } } = held;
    held.launch.push(batch, lightThrough);
    held.over ||= batch.some((event) => event.kind === 'process.exited');
    if (messages === null) return;
    messages.push(batch);
    if (!batch.some((event) => messages.asks(event))) return;
    // RW10 G13: nothing is told of it from here on; its stream opens anew once whoever flushed is done with this one
    this.#held = null;
    this.#windows = 'unsure';
    const token = this.#token;
    queueMicrotask(() => {
      if (this.#token !== token || !this.#running || this.#sub === null) return;
      this.#deps.log(`lane B: ${this.link.name}/${this.state.app}: something of ${launchId} was taken back; its opening is asked for anew`);
      this.#reopen();
    });
  }

  #sayBatches(all: SessionEvent[]): void {
    const { batchMax } = this.#deps.timing;
    for (let i = 0; i < all.length; i += batchMax) this.#emit('session.eventBatch', { appSessionId: this.state.app, events: all.slice(i, i + batchMax) });
  }

  /** Runs `again` on the idle backoff, doubling up to `cap`. */
  #later(again: () => void, cap = this.#deps.timing.idleRetryMs[1]): void {
    this.#retry.later(() => void (this.#running && again()), cap);
  }

  /** Every timer, subscription and wait of the run before. */
  #halt(): void {
    this.#token = {};
    this.#run = {};
    this.#started = false;
    this.#pendingGap = null; // the next subscription's opening from the cursor says it again
    if (this.#sub !== null) this.#cursor = this.#sub.cursor() ?? this.#cursor;
    this.#sub?.close();
    this.#sub = null;
    this.#retry.stop();
    this.#reads.stop();
    this.#flush();
    for (const waiter of [...this.#waiters]) waiter();
  }
}
