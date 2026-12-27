// The app-owned message queue (charter §4.2 "Queue ownership", §4.4; C3 execution document, Interfaces "Queue, steer,
// interrupt", M4). Every send is an entry: submitted at once when the session is not busy, queued otherwise, so two
// quick sends at an idle engine serialise. A submission is persisted as `submitting` with its minted uuid before the
// `user` frame is written, becomes `released` at the engine's `command_lifecycle` for that uuid, and leaves the list
// at the `turn.ended` naming it, at a lifecycle that drops it before it started (retired `dropped`, never re-sent), or at
// the process's exit (retired `interrupted`, never re-sent). The release rule: a
// main-lane, non-receipt `turn.ended` submits the head, and so does a `cancelled` or `discarded` drop before start (no turn.ended will follow it; a `refused` one pauses), while the queue is not paused and the session is idle, so nothing
// is ever released into a running turn, an engine-initiated one (`task-notification`) included, nor while a prompt the
// host wrote (a steer) waits for the engine to start it; after an engine turn a
// head that cannot go (not ready, write failed) pauses the queue with an info notice. A submission a crash interrupted comes back as the
// `uncertain` head of a paused queue for the human to re-send or remove. Steer bypasses the queue with `priority:
// 'now'` (or `'next'` on request). Every change is saved through the store before `onChange` fires. Releases and pauses are journaled as
// `meta queue` rows and the queue's warnings as `meta notice` rows (the normaliser maps those to `notice.posted`).
// W1: a `next` steer (Enter while a turn runs) is a pending steer until the engine starts it or drops it, published
// with the queue so the composer can offer "Hold until the turn ends": `hold` withdraws it from the engine
// (`cancel_async_message`, pass3/steer-next-cancelled) and appends it to the app queue, remembering its uuid.
// P2-C: every transition of a prompt through the queue is a `meta queue` row (`transition`; the P2-C document, Design
// §6's row table), journaled at the transition and before the change is published, so the normaliser's
// `queue.transition` for it precedes any snapshot showing its effect. The exception is `release` and `promote`: each is
// journaled after the persist that makes the submission durable, which already publishes the entry `submitting` with
// its uuid, and before the write (that snapshot shows the entry alive, which the row then says too). Every steer the
// engine was handed ends on record: a lifecycle, a row, or `abandon` at the exit or at the next launch's recovery when
// the host died with it. `cancelSteer` drops a pending steer unqueued.
import { randomUUID } from 'node:crypto';
import { queueTransaction } from './store/queue-transaction';
import type { QueueDropReason, QueueTransitionAction, SessionEvent } from '@shared/graph/events'; // P2-C: the transition names
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { SendContentSchema, WITHDRAWN_MAX, type PendingSteer, type QueueEntry, type QueuePauseReason, type QueueState, type SendContent, type SessionStateStore } from '@shared/engine/session-state-store';
import type { UserInputFrame } from '@shared/wire/frames';
import { personContent } from '@shared/maws/sheet-ring'; // the question sheet's C5, M4: a person's text is never the ring

export const ACK_TIMEOUT_MS = 5_000;
// W1: the plain stop's whole withdrawal phase (holdAll), so its interrupt is written well inside the bounded IPC budget
// (8 s, under main's 10 s deadline) however long the engine leaves a cancel unanswered (each has its own 8 s timeout).
export const HOLD_ALL_DEADLINE_MS = 2_000;
const DROPPED_BEFORE_START: ReadonlySet<string> = new Set(['cancelled', 'discarded', 'refused']);
// P2-C: the `meta queue` row a recovery journals once it has stated what the launches before it left (not a prompt's
// transition: the normaliser maps nothing for it); the journal read of unsettled steers takes it as its boundary
export const RECOVERED_ACTION = 'recovered';

export type ReleaseTrigger = 'send' | 'turn_ended' | 'resume' | 'dropped' | 'hold'; // `hold`: a host sequence or steer withdrawal stopped holding the queue
export type SteerPriority = 'now' | 'next';
export type PauseReason = QueuePauseReason; // C7: the whole closed set the queue journals (QUEUE_PAUSE_REASONS)
// RW1's delayed controls (experimental turn-bound Stop): where a Stop asks its binding (`stop`'s `stands`)
export type StopPhase = 'paused' | 'held' | 'write';
export type ExitKind = 'quit' | 'stop' | 'archive' | 'crash' | 'unknown' | 'budget' | 'idle'; // C12: a release pauses nothing, like `stop` (E10: an idle release either)

export interface MessageQueueDeps {
  appSessionId: AppSessionId;
  store: SessionStateStore;
  write: (frame: UserInputFrame, opts?: { preface?: Record<string, unknown>[]; flushed?: () => void }) => Promise<void>; // the process's OutboundWriter: resolves at the flushed out row, rejects after a write_failed row; `preface` rows are journaled just before the out row, only with a successful write; `flushed` runs at the out row, before the engine's rows the writer drains
  meta: (frame: Record<string, unknown>) => void; // journals a meta row (queue, notice) through the session's record path
  turnOpen: () => boolean; // the normaliser holds a main-lane turn open
  canWrite: () => boolean; // the process is ready
  cancel: (messageUuid: MessageUuid) => Promise<boolean>; // W1: `cancel_async_message`; true when the engine withdrew the message from its queue
  sendNow: (messageUuid: MessageUuid) => Promise<string | undefined>; // UX wave U4a: `interrupt { send_now }`; the answer's `send_now`, undefined when it has none
  onChange: (queue: QueueState) => void;
  onPauseChange?: (paused: boolean) => void; // immediate pause, committed resume/recovery; never a save snapshot
  log?: (message: string) => void;
  ackTimeoutMs?: number;
  holdAllDeadlineMs?: number; // W1: HOLD_ALL_DEADLINE_MS by default
  // P2-C: the steers an earlier launch wrote and left unstated (its host died with it; prompt-history.ts
  // `unsettledPrompts`), read at recovery, each abandoned as a row; absent, none
  unsettled?: () => Promise<MessageUuid[]>;
  // P4-A3: the content a submission's frame carries, made from the entry's (the linked reads); the entry keeps its own.
  // A steer's frame is written as it is: its write must stay ordered with a stop's hold.
  prepare?: (content: SendContent) => Promise<Prepared>;
  // Ticket 790: a host sequence the queue's pause also holds (clear and implement), so an interrupt pause is not
  // empty while one is staged; absent, none
  holdsSequence?: () => boolean;
  // Ticket 790: a main-lane turn is open (the normaliser's current turn), which a Stop's phase waits to end; `turnOpen`
  // also counts work that holds the queue like a turn and may end with no turn end. Absent, `turnOpen`
  mainTurnOpen?: () => boolean;
  // The question sheet's C5, M4 (§V): `registered`, a host steer's uuid, told inside `steer` before its frame is written
  // (the writer drains the engine's rows for it before the write resolves); `personWrote`, a person's own words written
  // to the engine (a submission, a promotion, a person's steer), which ends the sheet's Stop's hold: run at the flush, so
  // a hold an aborted end takes among the rows the writer drains next is not cleared by this write (M4 fix wave 1); `settled`, the queue has settled a
  // frame the engine ended without a turn (a submission dropped before start, a host steer's end) and considered its head
  registered?: (messageUuid: MessageUuid) => void;
  personWrote?: () => void;
  settled?: () => void;
}

// P4-A3: a submission's prepared content, and what keeps or undoes the preparation's effects: `settle(true)` once that
// content reached the pipe, `settle(false)` when it did not (paused, removed, edited, exited or not written).
export interface Prepared {
  content: SendContent;
  settle(written: boolean): void;
}

export class QueueEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueEntryError';
  }
}

export class MessageQueue {
  private entries: QueueEntry[] = [];
  private paused = false;
  private releasePaused = false; // a requested Resume is persisted as unpaused, but cannot release until committed
  private pauseVersion = 0; // a later Stop/Resume supersedes an earlier in-flight Resume
  private pauseReason: PauseReason | null = null; // C7: set with every pause, cleared on resume; null for a paused queue loaded from a state file older than the field
  private loaded = false; // recover() ran: before it the queue owns nothing and must never overwrite the stored one
  private exitedUnloaded = false; // the process exited before recovery finished: recovery stops before it settles anything (F-AB)
  private readonly ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly started = new Set<string>(); // queue ids whose submission the engine started
  private readonly saving = new Set<Promise<void>>(); // store saves not yet settled
  private steers: PendingSteer[] = []; // W1: `next` steers written and not yet started or dropped, in write order
  private withdrawn: MessageUuid[] = []; // W1: the steers held back into the app queue, the last WITHDRAWN_MAX
  private readonly withdrawing = new Set<MessageUuid>(); // W1: steers one hold or stop has claimed and not yet settled
  // P2-C: every steer written (any priority, a promotion's included) whose end no lifecycle or row has stated yet; the
  // exit abandons what is left, so no prompt the engine was handed outlives the process unrecorded
  private readonly unended = new Set<MessageUuid>();
  private preparing: QueueEntry | null = null; // P4-A3: the submission whose frame is being prepared (the queue is busy)
  private stopping = 0; // ticket 790: Stops whose pause, hold and interrupt (`stop`) are still running
  private stoppedTurn = false; // ticket 790: a Stop's interrupted turn had not ended when its interrupt was answered
  // RW1 (experimental turn-bound Stop): the pause is only that of bound Stops, any of which may still be refused: none has
  // written its interrupt or held a steer, and nobody else paused. It goes with the last of them (`endInterruptPause`)
  private provisional = false;
  private holding = 0; // RW1: withdrawals a hold (`holdSteers`) started and not yet settled, one past its deadline among them
  private turnEnds = 0; // ticket 790: main-lane turn ends seen, so a Stop tells the turn it interrupted from a successor
  private removing = 0; // ticket 790: removals whose save has not committed (a failed one puts its row back)
  // The question sheet's C5, M4 (§V): the host's own steers (the sheet's ring) written and not yet ended by their last
  // lifecycle: in no published state, never held or cancelled by the person's commands, withdrawn by every Stop
  private readonly hostSteers = new Set<MessageUuid>();
  private readonly unflushed = new Set<MessageUuid>(); // the question sheet's C5 (branch review): steers registered, not yet flushed
  private readonly log: (message: string) => void;

  constructor(private readonly deps: MessageQueueDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[engine-host ${deps.appSessionId} queue] ${message}`));
  }

  get state(): QueueState {
    // C7: pauseReason; W1: steers and withdrawn, present only when there are any (absent reads as none)
    return structuredClone({ entries: this.entries, paused: this.paused, pauseReason: this.pauseReason, ...(this.steers.length > 0 && { steers: this.steers }), ...(this.withdrawn.length > 0 && { withdrawn: this.withdrawn }) });
  }

  // A turn is open, or an entry is `submitting`, or a `released` entry's turn has not ended.
  get busy(): boolean {
    return this.deps.turnOpen() || this.preparing !== null || this.entries.some((e) => e.state !== 'queued');
  }

  // The question sheet's C5 (the branch review, finding 1): the one thing the sheet's ringer asks of the queue, true from
  // the host's acceptance of a person's message until the engine has it as a turn and that turn has ended: the queue
  // not yet recovered or adopted (its entries are still the store's); any entry in the app queue, whatever its state (a
  // submission waits from `send` until its turn's end retires it, and its successor is an entry before its own write);
  // any steer registered and not yet flushed (from `steer` until its out row); a steer claimed for a withdrawal (a hold,
  // a Stop's or a cancel), whose engine `cancelled` ends its unstarted count before the reply that makes it an entry; a
  // removal not yet saved, which puts its entry back if the save fails; and `busy` (an open turn, which the normaliser
  // holds from the out row of any written frame until its turn ends, and a submission's preparation)
  ringWaits(): boolean {
    return !this.loaded || this.entries.length > 0 || this.unflushed.size > 0 || this.withdrawing.size > 0 || this.removing > 0 || this.busy;
  }

  // recover() ran: until then the persisted queue is the store's, never this object's (`session.queue.list`, M5)
  get recovered(): boolean {
    return this.loaded;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get queuedCount(): number {
    return this.entries.filter((e) => e.state === 'queued').length;
  }

  // Loads the persisted queue for a new process: a `submitting` entry (the host or the app died between the persist and
  // the acknowledgement) becomes the uncertain head of a paused queue; a `released` entry is retired `interrupted`.
  async recover(): Promise<void> {
    await queueTransaction(this.deps.store, this.deps.appSessionId, async () => {
      const loaded = await this.deps.store.loadQueue(this.deps.appSessionId);
      // P2-C: what an earlier launch that died with its host left unstated, abandoned with the stored pending steers
      // A failed read keeps startup going but leaves no `recovered` row: that row certifies the leftovers were read and
      // stated, so the next launch's walk goes on past this one and reads them again.
      const prior = await (this.deps.unsettled?.() ?? Promise.resolve([])).catch((error: unknown) => {
        this.log(`the earlier launches' unsettled steers could not be read: ${messageOf(error)}`);
        return null;
      });
      // The process exited while the store or the journals were read: its exit row is written and the journal closed, so
      // nothing settled now could be stated. The stored queue stays as it was and the next launch recovers it whole.
      if (this.exitedUnloaded) {
        this.log('the process exited before the queue was recovered; the stored queue is left for the next launch');
        return;
      }
      for (const uuid of prior ?? []) this.unended.add(uuid);
      this.entries = loaded.entries;
      this.paused = loaded.paused;
      this.releasePaused = this.paused;
      this.pauseReason = loaded.paused ? (loaded.pauseReason ?? null) : null; // C7
      this.steers = loaded.steers ?? []; // W1: a pending steer lived in the engine process that is gone; P2-C: settleAfterExit abandons each as a row
      this.withdrawn = loaded.withdrawn ?? [];
      this.loaded = true;
      if (loaded.corrupt !== null) {
        // the state file was unreadable and kept aside: never a silent empty queue (M4 review)
        if (!this.paused) this.pauseFor('state_corrupt'); // C7: through pauseFor
        this.notice(`state:corrupt:${this.deps.appSessionId}`, `This session's saved queue and grants could not be read; the file was kept at ${loaded.corrupt} and the session started without them.`);
      }
      this.settleAfterExit();
      this.endInterruptPause(); // ticket 790: a Stop's pause another launch or build left with nothing in it
      if (prior !== null) this.journal({ event: 'queue', action: RECOVERED_ACTION }); // P2-C: the earlier launches' leftovers are on record from here
      await this.persist(); // rejects: a recovery that cannot be saved is an initialization failure
      this.deps.onPauseChange?.(this.releasePaused);
    });
  }

  // P5 O16 M3 (Interfaces §D): the queue of a process an engine host adopts, which lives on. The stored queue as the old
  // manager last saved it, nothing settled as an exit would (its released prompts run in the same process, its pending
  // steers wait in the same engine queue); `unended`, the steers this launch wrote that its journal does not end, so its
  // exit still abandons them; a `submitting` entry whose frame the journal never shows written (`written`, the user
  // frames' uuids it holds) is the uncertain head of a paused queue, as at a recovery, since its write never happened.
  // No `recovered` row: this launch's own first recovery wrote it. A submission a main-lane turn end in the journal names
  // (`ended`, fix wave 1) completed under the old manager after its last save: settled here, never left live or resent.
  // Ticket 790: `interrupted`, the journal shows a plain interrupt written while the turn still open ran (the old manager's
  // Stop reached it); absent, it does not.
  // The question sheet's C5, M4 (§V): `hostSteers`, the rings the journal shows written and neither started, dropped nor
  // named by a result, restored as the host's own kind, so a Stop after the adoption withdraws them.
  async adopt(evidence: { written: ReadonlySet<string>; unended: readonly MessageUuid[]; ended: ReadonlySet<string>; interrupted?: boolean; hostSteers?: readonly MessageUuid[] }): Promise<void> {
    await queueTransaction(this.deps.store, this.deps.appSessionId, async () => {
      const loaded = await this.deps.store.loadQueue(this.deps.appSessionId);
      if (this.exitedUnloaded) return;
      this.paused = loaded.paused;
      this.releasePaused = this.paused;
      this.pauseReason = loaded.paused ? (loaded.pauseReason ?? null) : null;
      this.steers = loaded.steers ?? [];
      this.withdrawn = loaded.withdrawn ?? [];
      for (const uuid of evidence.unended) this.unended.add(uuid);
      for (const uuid of evidence.hostSteers ?? []) this.hostSteers.add(uuid);
      const uncertain: QueueEntry[] = [];
      const kept: QueueEntry[] = [];
      for (const entry of loaded.entries) {
        if (entry.state !== 'queued' && entry.messageUuid !== null && evidence.ended.has(entry.messageUuid)) {
          this.clearAck(entry.queueId);
          continue;
        }
        if (entry.state === 'submitting' && (entry.messageUuid === null || !evidence.written.has(entry.messageUuid))) {
          this.transition('uncertain', { queueId: entry.queueId, messageUuid: entry.messageUuid });
          uncertain.push({ ...entry, state: 'queued', messageUuid: null, submittedAt: null, uncertain: true, steer: false });
          this.notice(`queue:uncertain:${entry.queueId}`, 'A message may not have been delivered while the engine host restarted. Check the transcript, then resume the queue to send it or remove it.');
          continue;
        }
        if (entry.state === 'released') this.started.add(entry.queueId);
        kept.push(entry);
      }
      this.entries = [...uncertain, ...kept];
      this.loaded = true;
      if (uncertain.length > 0 && !this.paused) this.pauseFor('uncertain');
      if (loaded.corrupt !== null) {
        if (!this.paused) this.pauseFor('state_corrupt');
        this.notice(`state:corrupt:${this.deps.appSessionId}`, `This session's saved queue and grants could not be read; the file was kept at ${loaded.corrupt} and the session went on without them.`);
      }
      // ticket 790: as at a recovery, except that the live process may still run the turn the old manager's Stop
      // interrupted: the Stop's phase lasts until that turn ends, as it would have there. Only on the journal's word that the
      // open turn is the one interrupted: a pause that outlived its turn (it held a row) says nothing of a later turn.
      if (this.paused && this.pauseReason === 'interrupt' && evidence.interrupted === true && (this.deps.mainTurnOpen ?? this.deps.turnOpen)()) this.stoppedTurn = true;
      this.endInterruptPause();
      await this.persist();
      this.deps.onPauseChange?.(this.releasePaused);
    });
  }

  async send(content: SendContent): Promise<{ entry: QueueEntry; disposition: 'sent' | 'queued' }> {
    this.checkContent(content);
    if (!this.deps.canWrite()) throw new QueueEntryError('the session is not ready');
    const entry: QueueEntry = { queueId: randomUUID(), appSessionId: this.deps.appSessionId, content, createdAt: new Date().toISOString(), state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    this.endInterruptPause(); // ticket 790: saved with this entry, so a message queued behind a turn goes at its end
    // Stop holds the text already waiting, not a fresh instruction written after the turn stopped. This one
    // submission may bypass that interrupt pause, without resuming the older entries. Other pauses retain FIFO.
    const interruptPauseVersion = this.releasePaused && this.pauseReason === 'interrupt' ? this.pauseVersion : undefined;
    const submitNow = !this.busy && (interruptPauseVersion !== undefined || (!this.releasePaused && this.queuedCount === 0));
    this.entries.push(entry);
    if (!submitNow) {
      try {
        await this.persist();
      } catch (error) {
        await this.storeFailed(entry, error);
      }
      return { entry: structuredClone(entry), disposition: 'queued' };
    }
    const sent = await this.submit(entry, 'send', 'write_failed', interruptPauseVersion);
    return { entry: structuredClone(entry), disposition: sent ? 'sent' : 'queued' };
  }

  // An edit that cannot be saved is undone and rejects.
  async edit(queueId: string, content: SendContent): Promise<QueueEntry> {
    this.checkContent(content);
    const entry = this.queued(queueId);
    const before = { content: entry.content, uncertain: entry.uncertain };
    entry.content = content;
    entry.uncertain = false; // an edit is the human's decision about an uncertain entry
    try {
      await this.persist();
    } catch (error) {
      Object.assign(entry, before);
      throw error;
    }
    return structuredClone(entry);
  }

  // A removal that cannot be saved is undone and rejects. P2-C: its row is written once the removal is saved, before it
  // is published, since an undone removal states nothing.
  async remove(queueId: string): Promise<void> {
    const entry = this.queued(queueId);
    const index = this.entries.indexOf(entry);
    this.entries = this.entries.filter((e) => e !== entry);
    this.removing++; // ticket 790: still held until the removal is saved
    try {
      await this.persist(() => this.transition('remove', { queueId }));
    } catch (error) {
      this.entries.splice(index, 0, entry);
      throw error;
    } finally {
      this.removing--;
    }
    if (this.endInterruptPause()) await this.persist().catch((error: unknown) => this.log(`the empty pause's end not saved: ${messageOf(error)}`)); // ticket 790: the last held row removed
  }

  // The composer's Resume is setPaused(false), which also submits the head when the session is not busy.
  async setPaused(paused: boolean): Promise<void> {
    if (paused) return this.pause('user');
    if (this.paused) {
      const reason = this.pauseReason; // C7
      const version = ++this.pauseVersion;
      this.paused = false;
      this.provisional = false; // RW1: the person's from here, a failed Resume's pause included
      this.pauseReason = null; // C7
      try {
        await this.persist();
      } catch (error) {
        if (version === this.pauseVersion) {
          this.paused = true; // the Resume failed; keep the release gate closed
          this.pauseReason = reason; // C7
        }
        throw error;
      }
      if (version !== this.pauseVersion) return; // a later pause/resume owns the gate
      this.releasePaused = false;
      this.journal({ event: 'queue', action: 'resume', reason: 'user' });
      this.deps.onPauseChange?.(false);
    }
    await this.releaseHead('resume');
  }

  async pause(reason: PauseReason): Promise<void> {
    this.provisional = false; // RW1: an explicit pause; a bound Stop marks its own again (`stop`)
    if (this.paused) {
      ++this.pauseVersion; // a fresh Stop also holds an in-flight post-stop preparation
      return;
    }
    this.pauseFor(reason); // C7: through pauseFor
    await this.persist();
  }

  // Ticket 790: the Stop's part in the queue (the session's `interrupt`): the interrupt pause, then with `hold` every
  // waiting `next` steer held (holdAll), then `interrupt` (the engine's interrupt, written and answered), whose answer
  // or failure this resolves or rejects with. An interrupt pause holds what waited at the Stop; once the Stop's phase is
  // over and it holds nothing (no queued or unacknowledged entry, no steer being withdrawn, no removal unsaved, no host
  // sequence staged) it ends, so a message queued later behind a turn goes at that turn's end instead of waiting for a
  // Resume. The phase lasts until the interrupted turn has ended (the interrupt's answer can precede that turn's end), so
  // whatever reaches the queue meanwhile, a message being queued or submitted as the Stop arrives among it, stays held.
  // A pause that failed to save ends nothing.
  // The interrupted turn is the one the interrupt request reaches: open when the interrupt is answered, unless a main-lane
  // turn ended since the request went out (then that end was the interrupted turn's, and a turn open now is a successor,
  // a steer the hold's deadline left with the engine started in the same inbound drain, which the phase does not wait
  // for). A turn that ended while the pause was saved or the steers withdrawn ended before the request, and a successor
  // started then is the one the request reaches.
  // RW1's delayed controls (experimental turn-bound Stop): `stands`, the Stop's binding to the turn it was pressed on,
  // asked once its pause is taken (`paused`), before each cancel of the hold and the host's withdrawal and after them
  // (`held`), and last, directly before the interrupt (`write`). A throw is a Stop that wrote nothing: nothing further is
  // cancelled, the claims not acted on go back, and no interrupted turn is awaited. The pause bound Stops take is
  // `provisional`, theirs together however many overlap: once the last of them is over with no interrupt written, no
  // steer held back and no pause or Resume of anyone else's since, it is lifted and the head considered, so work a turn's
  // end met under it is not pinned; otherwise it ends only as an empty one does. What a cancel already took is not undone
  // or re-sent: a steer held into the app queue, however late its cancel was answered, keeps the pause, as a plain Stop's
  // hold does, and a host steer withdrawn stays withdrawn.
  // RW6: `settled`, awaited before that last asking: a bound Stop's wait for output received and not yet read.
  async stop<T>(opts: { hold: boolean; stands?: (phase: StopPhase) => void; settled?: () => Promise<void> }, interrupt: () => Promise<T>): Promise<T> {
    this.stopping++;
    let endsAtRequest: number | null = null; // set once the interrupt is to be written
    let paused = false;
    try {
      const provisional = opts.stands !== undefined && (this.provisional || !this.paused);
      const pausing = this.pause('interrupt');
      this.provisional = provisional; // taken synchronously, before the save
      await pausing.catch((error: unknown) => {
        this.provisional = false; // not a refusal: a pause that could not be saved stays, for every Stop under it
        throw error;
      });
      paused = true;
      opts.stands?.('paused');
      if (opts.hold) await this.holdSteers(opts.stands);
      opts.stands?.('held');
      await this.withdrawHostSteers(opts.stands); // the question sheet's C5, M4: every Stop, whatever its options
      if (opts.settled !== undefined) await opts.settled();
      opts.stands?.('write');
      this.provisional = false;
      endsAtRequest = this.turnEnds;
      return await interrupt();
    } finally {
      this.stopping--;
      if (paused && this.turnEnds === endsAtRequest && (this.deps.mainTurnOpen ?? this.deps.turnOpen)()) this.stoppedTurn = true; // the interrupted turn's end (onTurnEnded) ends the phase
      else if (paused) await this.settleInterruptPause();
    }
  }

  // The question sheet's C5, M4 (§V): a Stop is in progress, or the turn it interrupted has not ended. One Stop takes one
  // hold: `stopping` falls when the interrupt is answered, which can be before the interrupted turn ends.
  stopOwns(): boolean {
    return this.stopping > 0 || this.stoppedTurn;
  }

  // The turn a written Stop interrupted has not ended: its end is that Stop's (a Stop not yet written may be refused, RW1).
  get awaitsStoppedTurn(): boolean {
    return this.stoppedTurn;
  }

  // The question sheet's C5, M4 (§V): the engine ended the host's own steer without a turn (the tool dropped the ring).
  // The head is considered, under the ordinary gates; nothing is forgotten that its last lifecycle will not forget.
  ringSettled(messageUuid: MessageUuid): void {
    void messageUuid;
    this.releaseThenSettled();
  }

  // Between a Stop's pause and its interrupt: each unstarted host steer is cancelled in the engine, under the hold's
  // deadline, so the interrupt is written promptly. One the engine withdrew is journaled `cancel` and forgotten; one it had
  // taken stays the host's until its lifecycle; a cancel that fails is logged and leaves it so.
  // RW1 (experimental): a bound Stop's `stands` asked before each cancel; once it throws no further cancel starts, the
  // ones out settle, and the throw is rethrown.
  private async withdrawHostSteers(stands?: (phase: StopPhase) => void): Promise<void> {
    const waiting = [...this.hostSteers].filter((uuid) => this.unended.has(uuid)); // a started one is past withdrawing
    if (waiting.length === 0 || !this.deps.canWrite()) return;
    let refusal: { error: unknown } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.deps.holdAllDeadlineMs ?? HOLD_ALL_DEADLINE_MS);
      (timer as { unref?: () => void }).unref?.();
    });
    const withdrawals = waiting.map(async (uuid) => {
      if (refusal) return;
      try {
        stands?.('held');
      } catch (error) {
        refusal = { error };
        return;
      }
      this.withdrawing.add(uuid);
      try {
        if (!(await this.deps.cancel(uuid))) return;
        this.hostSteers.delete(uuid);
        this.unended.delete(uuid);
        this.transition('cancel', { messageUuid: uuid });
      } catch (error) {
        this.log(`the sheet's ring could not be withdrawn: ${messageOf(error)}`);
      } finally {
        this.withdrawing.delete(uuid);
      }
    });
    await Promise.race([Promise.all(withdrawals), deadline]);
    clearTimeout(timer);
    if (refusal) throw (refusal as { error: unknown }).error;
  }

  // Ticket 790: the interrupt pause ended and saved, where `endInterruptPause` ends it now. RW1: a provisional one may end
  // with messages waiting, so the head is then considered under the ordinary gates (a turn that ended under it released
  // nothing).
  private async settleInterruptPause(): Promise<void> {
    const refused = this.provisional;
    if (!this.endInterruptPause()) return;
    await this.persist().catch((error: unknown) => this.log(`the interrupt pause's end not saved: ${messageOf(error)}`));
    if (refused) await this.releaseHead('hold').catch((error: unknown) => this.log(`release after a refused Stop failed: ${messageOf(error)}`));
  }

  // Steer: written at once, never entering the app queue (§4.2). On 2.1.283 `now` (the command's default)
  // preempts the running turn and runs as the next turn (M6 live 3.7); `next` (the composer's
  // Send during a turn, W10; C8b's relay) folds into the running turn at its next tool boundary, and one result names both prompts
  // (pass3/steer-next seq 71, 239).
  // E1: `preface` rows ride the steer's own write (an async ask's `maws_ask_answered`), journaled only if it succeeded;
  // given as a function, it is made from the steer's uuid (the sheet's ring's `sheet_ring` row).
  // The question sheet's C5, M4 (§V): `host`, the host's own steer (the ring): refused while a Stop is in progress, its
  // uuid told to `registered` before the write, kept in no published state and forgotten at its last lifecycle.
  // The question sheet's C5, M4: `person`, the person's own words (the session's steer command), whose flush ends the
  // sheet's hold; `ask`'s steer and the host's own are not.
  async steer(content: SendContent, opts: { priority?: SteerPriority; preface?: Record<string, unknown>[] | ((messageUuid: MessageUuid) => Record<string, unknown>[]); host?: true; person?: true } = {}): Promise<{ messageUuid: MessageUuid }> {
    this.checkContent(content);
    if (!this.deps.canWrite()) throw new QueueEntryError('the session is not ready');
    if (opts.host && this.stopping > 0) throw new QueueEntryError('a Stop is in progress');
    const uuid = randomUUID() as MessageUuid;
    const next = opts.priority === 'next' && !opts.host;
    if (next) this.registerSteer(uuid, content);
    if (opts.host) {
      this.hostSteers.add(uuid);
      this.deps.registered?.(uuid);
    }
    this.unended.add(uuid); // P2-C: before the write, whose settle may drain its lifecycle
    if (!opts.host) this.unflushed.add(uuid); // the branch review, finding 1: a ring waits until it is the engine's
    const preface = typeof opts.preface === 'function' ? opts.preface(uuid) : opts.preface;
    const flushed = () => {
      this.unflushed.delete(uuid);
      if (opts.person) this.deps.personWrote?.();
    };
    try {
      await this.deps.write({ type: 'user', uuid, message: { role: 'user', content }, parent_tool_use_id: null, origin: { kind: 'human' }, priority: opts.priority ?? 'now' }, { ...(preface && { preface }), flushed });
    } catch (error) {
      this.unflushed.delete(uuid);
      this.unended.delete(uuid); // P2-C: never written
      this.hostSteers.delete(uuid);
      if (next) {
        this.steers = this.steers.filter((s) => s.messageUuid !== uuid);
        await this.announceSteers(); // a save during the write may have published it
      }
      throw error;
    }
    if (next) await this.announceSteers();
    return { messageUuid: uuid };
  }

  // W1: a `next` steer is pending until the engine starts or drops it (onLifecycle). It is registered before its write,
  // since the writer's settle drains the inbound frames it held (the engine's lifecycle for this uuid among them) before
  // the write's promise resolves; taken back if the write fails. Its saves are only announcements (a pending steer is
  // the engine's, so a lost save loses nothing).
  private registerSteer(messageUuid: MessageUuid, content: SendContent): void {
    this.steers = [...this.steers, { messageUuid, content, createdAt: new Date().toISOString() }];
  }

  private async announceSteers(): Promise<void> {
    await this.persist().catch((error: unknown) => this.log(`pending steers not saved: ${messageOf(error)}`));
  }

  // W1: "Hold until the turn ends": the pending steer is withdrawn from the engine's queue and appended to the app
  // queue, which releases it when the turn ends like any held message (at once if the turn ended while it was being
  // withdrawn). Refused when the engine has already taken it (it was folded into the turn, or started) or answers that
  // it had nothing to withdraw, and while another hold or a stop is withdrawing it (that one settles it; a second
  // cancel would only be answered `false` and take back the first one's marker).
  async hold(messageUuid: MessageUuid): Promise<QueueEntry> {
    if (this.withdrawing.has(messageUuid)) throw new QueueEntryError('This message is already being held');
    const steer = this.steers.find((s) => s.messageUuid === messageUuid);
    if (!steer) throw new QueueEntryError('This message has already reached the running turn');
    if (!this.deps.canWrite()) throw new QueueEntryError('the session is not ready');
    this.claim([messageUuid]);
    await this.persist().catch((error: unknown) => this.log(`hold not announced: ${messageOf(error)}`));
    const entry = await this.withdraw(steer); // a failed cancel rejects here
    if (!entry) throw new QueueEntryError('This message has already reached the running turn');
    // The turn may have ended during the cancel's round trip, finding nothing to release: the usual gates (not paused,
    // idle, ready) decide whether the head goes now.
    await this.releaseHead('hold');
    return structuredClone(entry);
  }

  // W1: the plain stop (⌘., the Stop button, a route switch) holds every waiting `next` steer in the app queue before
  // the session interrupts the engine, which would otherwise start a waiting steer as its own turn the moment the
  // running one is interrupted (pass3/steer-next-interrupted): the human's text is kept, as held rows, and nothing runs
  // until Resume or Send now. Each is withdrawn as `hold` withdraws one, in write order, appended and saved in that order
  // before the next cancel. One the engine took meanwhile (folded into the turn, or started) answers `cancelled: false`
  // and stays the engine's, never duplicated; a cancel that fails is logged and leaves it the engine's; one another hold
  // or stop is already withdrawing is left to that one. The whole phase has one deadline (HOLD_ALL_DEADLINE_MS) so the
  // interrupt is always written promptly: past it no further cancel starts (those steers stay the engine's), and the one
  // in flight settles in the background, still appended and saved as a held entry if the engine withdraws it. It never
  // throws: the stop goes on regardless. Resolves to the entries held before the deadline.
  async holdAll(): Promise<QueueEntry[]> {
    return this.holdSteers();
  }

  // holdAll's phase. RW1 (experimental): a bound Stop's `stands`, asked before each cancel; once it throws no further
  // cancel starts, every claim not yet acted on is given back, and the throw is rethrown with nothing released (the Stop
  // decides its pause and the release).
  private async holdSteers(stands?: (phase: StopPhase) => void): Promise<QueueEntry[]> {
    const waiting = this.steers.filter((s) => !this.withdrawing.has(s.messageUuid));
    if (waiting.length === 0 || !this.deps.canWrite()) return [];
    const phase = { expired: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'expired'>((resolve) => {
      timer = setTimeout(() => {
        phase.expired = true;
        resolve('expired');
      }, this.deps.holdAllDeadlineMs ?? HOLD_ALL_DEADLINE_MS);
      (timer as { unref?: () => void }).unref?.();
    });
    this.claim(waiting.map((s) => s.messageUuid)); // named before the cancels, as in hold()
    await this.persist().catch((error: unknown) => this.log(`hold not announced: ${messageOf(error)}`));
    const held: QueueEntry[] = [];
    let started = 0;
    let refusal: { error: unknown } | null = null;
    while (started < waiting.length && !phase.expired) {
      try {
        stands?.('held');
      } catch (error) {
        refusal = { error };
        break;
      }
      const withdrawal = this.withdrawForHold(waiting[started++]);
      const outcome = await Promise.race([withdrawal, deadline]);
      if (outcome === 'expired') {
        // the queue is paused by now; the gates decide, as after a hold, should it have been resumed meanwhile. RW1: one
        // that held nothing may have been the last thing a refused Stop's pause waited for
        void withdrawal.then((entry) => (entry ? this.releaseHead('hold') : this.settleInterruptPause())).catch((error: unknown) => this.log(`release after a late hold failed: ${messageOf(error)}`));
        break;
      }
      if (outcome) held.push(outcome);
    }
    clearTimeout(timer);
    const unstarted = waiting.slice(started).map((s) => s.messageUuid);
    if (unstarted.length > 0) {
      this.log(refusal ? `the Stop was refused: ${unstarted.length} waiting steer(s) left with the engine` : `the stop's hold ran out of time: ${unstarted.length} waiting steer(s) left with the engine`);
      await this.giveBack(unstarted);
    }
    if (refusal) throw refusal.error;
    await this.releaseHead('hold'); // gated as ever: a stop has paused the queue first
    return held.map((entry) => structuredClone(entry));
  }

  // One withdrawal of a hold, null when it held nothing. RW1: a steer it held keeps the pause, whenever its cancel was
  // answered; until it is, a refused Stop's pause waits for it (`holding`).
  private async withdrawForHold(steer: PendingSteer): Promise<QueueEntry | null> {
    this.holding++;
    try {
      const entry = await this.withdraw(steer);
      if (entry) this.provisional = false;
      return entry;
    } catch (error) {
      this.log(`a waiting steer could not be held: ${messageOf(error)}`);
      return null;
    } finally {
      this.holding--;
    }
  }

  // Named withdrawn before the cancel, so the engine's `cancelled` for it (which arrives before the answer) never reads
  // as a message that was not sent; and claimed, so no other hold or stop withdraws it meanwhile.
  // P2-C: each claim is a `withdraw` row, so the engine's own `cancelled` that follows reads as the host's withdrawal.
  private claim(uuids: MessageUuid[]): void {
    for (const uuid of uuids) {
      this.withdrawing.add(uuid);
      this.transition('withdraw', { messageUuid: uuid });
    }
    this.withdrawn = [...this.withdrawn, ...uuids].slice(-WITHDRAWN_MAX);
  }

  // A claim whose withdrawal did not happen, taken back by the one that made it (the steer stays the engine's). P2-C: a
  // `giveback` row for each claim still held; one an exit settled meanwhile was abandoned there and gives nothing back.
  private async giveBack(uuids: MessageUuid[]): Promise<void> {
    const gone = new Set(uuids);
    for (const uuid of uuids) if (this.withdrawing.delete(uuid)) this.transition('giveback', { messageUuid: uuid });
    for (const uuid of uuids) if (!this.steers.some((s) => s.messageUuid === uuid)) this.unended.delete(uuid); // P2-C: the engine ended it meanwhile (its lifecycle)
    this.withdrawn = this.withdrawn.filter((u) => !gone.has(u));
    this.endInterruptPause(); // ticket 790: a late withdrawal that held nothing
    await this.persist().catch((error: unknown) => this.log(`withdrawal's end not saved: ${messageOf(error)}`));
  }

  // P2-C (the P2-C document, Design §6 "Cancel"): a pending steer withdrawn from the engine and dropped, never appended to
  // the app queue, so a cancelled answer is never sent by its own cancellation (`hold` would release it into a turn that
  // ended during the round trip). Refused like `hold` while a hold, a stop or another cancel withdraws it;
  // `already_started` when it is not a pending steer (the engine took it, or never had it) or the engine answers it had
  // nothing to withdraw, the claim then given back; a failed cancel gives it back and rejects. On success its uuid stays
  // withdrawn (the transcript hides the dropped bubble as for a held steer). The head of the app queue is then considered
  // under the usual gates, as after a hold: a turn that ended while this steer was unstarted released nothing.
  async cancelSteer(messageUuid: MessageUuid): Promise<{ outcome: 'cancelled' | 'already_started' }> {
    if (this.withdrawing.has(messageUuid)) throw new QueueEntryError('This message is already being withdrawn');
    if (!this.steers.some((s) => s.messageUuid === messageUuid)) return { outcome: 'already_started' };
    if (!this.deps.canWrite()) throw new QueueEntryError('the session is not ready');
    this.claim([messageUuid]);
    await this.persist().catch((error: unknown) => this.log(`cancel not announced: ${messageOf(error)}`));
    let cancelled: boolean;
    try {
      cancelled = await this.deps.cancel(messageUuid);
    } catch (error) {
      await this.giveBack([messageUuid]);
      throw error;
    }
    if (!cancelled) {
      await this.giveBack([messageUuid]);
      return { outcome: 'already_started' };
    }
    this.withdrawing.delete(messageUuid);
    this.unended.delete(messageUuid);
    this.steers = this.steers.filter((s) => s.messageUuid !== messageUuid); // the engine's `cancelled` may have removed it already
    this.transition('cancel', { messageUuid });
    await this.persist().catch((error: unknown) => this.log(`cancelled steer not saved: ${messageOf(error)}`)); // a pending steer is the engine's: a lost save loses nothing
    await this.releaseHead('hold');
    return { outcome: 'cancelled' };
  }

  // UX wave U4a (the U4a document, Interfaces A): a pending steer of this session's own sent now through the engine's
  // send-now request, which moves a running call to the background rather than killing it. Refused while a hold, a Stop
  // or a cancel withdraws it; `nothing_waiting` without asking when it is not a pending steer (started, dropped, or never
  // one). It pauses nothing, holds nothing and removes nothing: the engine's `started` retires the steer, as for any. The
  // engine's word is read as itself; an answer without one is an engine that took the request for a plain interrupt
  // (decision 5): `stopped`. A failed request (a timeout) rejects and leaves everything as it was.
  async sendNow(messageUuid: MessageUuid): Promise<{ outcome: 'delivering' | 'stopped' | 'nothing_waiting' }> {
    if (this.withdrawing.has(messageUuid)) throw new QueueEntryError('This message is already being withdrawn');
    if (!this.steers.some((s) => s.messageUuid === messageUuid)) return { outcome: 'nothing_waiting' };
    if (!this.deps.canWrite()) throw new QueueEntryError('the session is not ready');
    const word = await this.deps.sendNow(messageUuid);
    return { outcome: word === undefined || word === 'stopped' ? 'stopped' : word === 'nothing_waiting' ? 'nothing_waiting' : 'delivering' };
  }

  // A claimed steer withdrawn from the engine (`cancel_async_message`): on `cancelled: true` a held entry, saved before
  // this resolves (the engine's own `cancelled` already saved a snapshot without the steer, so the entry must not wait
  // on anything else to reach the disk; a save that fails pauses the queue and keeps it in memory); on `false` (the
  // engine had taken it) null, and a failed cancel rejects, both giving the claim back.
  private async withdraw(steer: PendingSteer): Promise<QueueEntry | null> {
    let cancelled: boolean;
    try {
      cancelled = await this.deps.cancel(steer.messageUuid);
    } catch (error) {
      await this.giveBack([steer.messageUuid]);
      throw error;
    }
    if (!cancelled) {
      await this.giveBack([steer.messageUuid]);
      return null;
    }
    this.withdrawing.delete(steer.messageUuid);
    this.unended.delete(steer.messageUuid); // P2-C: the hold row ends it
    const entry = this.appendHeld(steer);
    try {
      await this.persist();
    } catch (error) {
      await this.storeFailed(entry, error); // kept in memory, the queue paused: nothing is lost
    }
    return entry;
  }

  // A withdrawn steer as a held entry at the app queue's end (its uuid already named withdrawn), journaled.
  private appendHeld(steer: PendingSteer): QueueEntry {
    this.steers = this.steers.filter((s) => s.messageUuid !== steer.messageUuid); // the engine's `cancelled` may have removed it already
    const entry: QueueEntry = { queueId: randomUUID(), appSessionId: this.deps.appSessionId, content: steer.content, createdAt: new Date().toISOString(), state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    this.entries.push(entry);
    this.journal({ event: 'queue', action: 'hold', queueId: entry.queueId, messageUuid: steer.messageUuid });
    return entry;
  }

  // A queued entry steered out of the queue, durably (M4 review): persisted as a `submitting` steer before the write
  // and removed only after the flush, so a crash on either side recovers it through the `uncertain` path like any
  // submission; a failed write puts it back as queued in its place and rejects. Its priority is steer's, `now` by default.
  async promote(queueId: string, opts: { priority?: SteerPriority } = {}): Promise<{ messageUuid: MessageUuid }> {
    const entry = this.queued(queueId);
    if (!this.deps.canWrite()) throw new QueueEntryError('the session is not ready');
    const uuid = randomUUID() as MessageUuid;
    Object.assign(entry, { state: 'submitting', messageUuid: uuid, submittedAt: new Date().toISOString(), uncertain: false, steer: true });
    const current = () => entry.state !== 'queued' && entry.messageUuid === uuid && this.entries.includes(entry);
    try {
      await this.persist();
    } catch (error) {
      if (current()) this.revert(entry);
      throw error;
    }
    if (!current()) throw new QueueEntryError('the session ended before the steer was written');
    const next = opts.priority === 'next';
    if (next) this.registerSteer(uuid, entry.content); // W1: a pending steer from before its write, as in steer()
    this.transition('promote', { queueId, messageUuid: uuid }); // P2-C: before the write, whose settle may drain U's start
    this.unended.add(uuid); // P2-C: whatever its priority, until a lifecycle or a row ends it
    try {
      await this.deps.write({ type: 'user', uuid, message: { role: 'user', content: personContent(entry.content) }, parent_tool_use_id: null, origin: { kind: 'human' }, priority: opts.priority ?? 'now' }, { flushed: () => this.deps.personWrote?.() });
    } catch (error) {
      this.unended.delete(uuid); // P2-C: the revert states it
      if (next) this.steers = this.steers.filter((s) => s.messageUuid !== uuid); // taken back, published with the revert
      if (current()) {
        this.revert(entry);
        await this.persist().catch((e: unknown) => this.log(`promote revert not saved: ${messageOf(e)}`));
      }
      throw error;
    }
    // flushed: the steer is the engine's now and the entry leaves the app queue
    this.entries = this.entries.filter((e) => e !== entry);
    this.endInterruptPause(); // ticket 790: the last held row sent now
    await this.persist().catch((e: unknown) => this.log(`promoted entry's removal not saved (a restart recovers it as uncertain): ${messageOf(e)}`));
    return { messageUuid: uuid };
  }

  // submitting → released: the engine acknowledges every stdin user frame with command_lifecycle (pass2/dialogs 5–6).
  // A submission the engine drops before it started (`cancelled`, `discarded`, `refused`: pass1/queue-and-interrupt
  // seq 191) will never be named by a turn.ended, so it is retired there with its own notice, no longer holds the queue
  // busy (whole-branch review), and after a `cancelled` or `discarded` drop the head is released under the usual gates
  // (not paused, idle, ready): no turn.ended will come to release it; a `refused` drop pauses the queue instead. An interrupt pauses the queue first, so the drops it causes release nothing. Once started,
  // its turn.ended retires it.
  onLifecycle(event: Extract<SessionEvent, { kind: 'command.lifecycle' }>): void {
    // P2-C: a start ends a written steer; so does a drop, unless the host is withdrawing it (its outcome row ends it)
    if (event.state === 'started' || event.state === 'completed' || (DROPPED_BEFORE_START.has(event.state) && !this.withdrawing.has(event.commandUuid))) this.unended.delete(event.commandUuid);
    // The question sheet's C5, M4 (§V): a host steer is forgotten at its last lifecycle, whoever caused it (`completed`,
    // or a drop with or without a `started` before it), and the head is considered as after a submission dropped before
    // start, under the ordinary gates; no notice is posted for it
    if ((event.state === 'completed' || DROPPED_BEFORE_START.has(event.state)) && this.hostSteers.delete(event.commandUuid)) {
      // M5 (§Y): a ring ended with no echo publishes no turn's end; with no main turn open, the run a Stop interrupted is
      // over, as at a turn's end (onTurnEnded)
      if (this.stoppedTurn && !(this.deps.mainTurnOpen ?? this.deps.turnOpen)()) {
        this.stoppedTurn = false;
        void this.settleInterruptPause().then(() => this.releaseThenSettled());
        return;
      }
      this.releaseThenSettled();
      return;
    }
    // W1: a pending steer ends at any lifecycle past `queued`: started (folded into the turn, or a turn of its own), or
    // dropped (cancelled, discarded, refused)
    if (event.state !== 'queued' && this.steers.some((s) => s.messageUuid === event.commandUuid)) {
      this.steers = this.steers.filter((s) => s.messageUuid !== event.commandUuid);
      this.persist().catch((error: unknown) => this.log(`pending steer's end not saved: ${messageOf(error)}`));
    }
    const entry = this.entries.find((e) => e.state !== 'queued' && e.messageUuid === event.commandUuid);
    if (!entry) return; // a steer, the plan sequence's frames, or an entry already retired (a late `cancelled`)
    if (event.state === 'started') this.started.add(entry.queueId);
    if (DROPPED_BEFORE_START.has(event.state) && !this.started.has(entry.queueId)) {
      this.entries = this.entries.filter((e) => e !== entry);
      this.clearAck(entry.queueId);
      this.started.delete(entry.queueId);
      this.transition('drop', { queueId: entry.queueId, messageUuid: entry.messageUuid, reason: event.state as QueueDropReason }); // P2-C
      // A refusal may describe the engine's state rather than this message: with messages waiting, pause instead of
      // draining the queue into it (coordinator ruling); resume is one click. An empty queue is not paused, or it would
      // silently hold the next send.
      const pause = event.state === 'refused' && !this.paused && this.queuedCount > 0;
      const text = `The engine ${event.state} a message before starting it, so it was not answered. Re-send it if you still want an answer.`;
      this.notice(`queue:dropped:${entry.queueId}`, pause ? `${text} The queue is paused; resume it to send the next message.` : text);
      if (pause) this.pauseFor('refused'); // C7: through pauseFor
      this.endInterruptPause(); // ticket 790: the submission the pause held back is gone
      void this.persist()
        .catch((error: unknown) => this.log(`retirement not saved: ${messageOf(error)}`)) // a stale released entry on disk retires at the next recovery
        .then(() => this.releaseHead('dropped'))
        .catch((error: unknown) => this.log(`release after a drop failed: ${messageOf(error)}`))
        .finally(() => this.deps.settled?.());
      return;
    }
    if (entry.state !== 'submitting') return;
    entry.state = 'released';
    this.clearAck(entry.queueId);
    this.endInterruptPause(); // ticket 790: an acknowledged submission is past the pause's hold
    // a lost save leaves `submitting` on disk, which recovery treats as uncertain: the safe side
    this.persist().catch((error: unknown) => this.log(`release not saved: ${messageOf(error)}`));
  }

  // The release rule. Entries the turn names leave the list (a `submitting` one too: a result naming it is proof of
  // delivery); then a human turn's end submits the head unless paused. Echo receipts and child lanes are not turns.
  async onTurnEnded(event: Extract<SessionEvent, { kind: 'turn.ended' }>): Promise<void> {
    if (event.isEchoReceipt || event.parentToolUseId !== null) return;
    this.turnEnds++; // ticket 790
    const named = new Set<string>(event.userMessageUuids);
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => {
      const done = e.state !== 'queued' && e.messageUuid !== null && named.has(e.messageUuid);
      if (done) {
        this.clearAck(e.queueId);
        this.started.delete(e.queueId);
      }
      return !done;
    });
    this.stoppedTurn = false; // ticket 790: a Stop's interrupted turn has ended, or a later one has
    const unpaused = this.endInterruptPause();
    if (this.entries.length !== before || unpaused) await this.persist().catch((error: unknown) => this.log(`turn end not saved: ${messageOf(error)}`)); // a stale entry on disk is retired at the next recovery
    if (event.origin === 'human' || event.origin === null) await this.releaseHead('turn_ended');
    else await this.releaseAfterEngineTurn();
  }

  // The question sheet's C5, M5's fix wave 1 (§Y): a ring's end that published no turn is a main-lane turn end to the
  // queue's own bookkeeping (a Stop's phase, the count a Stop's answer is read against), and names no entry; its head is
  // considered at the ring's last lifecycle (onLifecycle), not here.
  async onQuietTurnEnded(): Promise<void> {
    this.turnEnds++; // ticket 790
    this.stoppedTurn = false;
    await this.settleInterruptPause();
  }

  // A sequence can outlive the turn-ended callback (the writer drains inbound frames before resolving its write).
  // Reconsider the head once the hold drops, through the same paused/busy/ready checks as every ordinary release.
  async onSequenceEnded(): Promise<void> {
    await this.settleInterruptPause(); // ticket 790: the sequence was what the empty pause still held
    await this.releaseHead('hold');
  }

  // Ticket 790: a host sequence dropped without releasing (it failed, or its mode restore did): an empty interrupt pause
  // it held ends now. Nothing is released, as before.
  onSequenceDropped(): Promise<void> {
    return this.settleInterruptPause();
  }

  // Concern 1, as ruled (the coordinator's reading of "no release at an engine turn"): nothing is released into an
  // engine-initiated turn, but when one ends and leaves the session idle with entries waiting, the head goes exactly as
  // after a human turn. Only when it cannot go at that moment (the process is not ready, or the write fails) does the
  // queue pause (`engine_turn`) with an info notice naming the head, so nothing waits silently.
  private async releaseAfterEngineTurn(): Promise<void> {
    const head = this.entries.find((e) => e.state === 'queued');
    if (!head || this.releasePaused || this.busy) return;
    if (this.deps.canWrite()) {
      await this.submit(head, 'turn_ended', 'engine_turn');
      return;
    }
    this.pauseFor('engine_turn'); // C7: through pauseFor
    this.heldNotice(head);
    await this.persist().catch((error: unknown) => this.log(`hold not saved: ${messageOf(error)}`));
  }

  private interruptedNotice(entry: QueueEntry): void {
    this.notice(`queue:interrupted:${entry.queueId}`, 'A message was accepted, but the session ended before it was answered. Re-send it if you still want an answer.');
  }

  private heldNotice(head: QueueEntry): void {
    this.notice(`queue:held_after_engine_turn:${head.queueId}`, 'A background task finished while messages were queued, and the next one could not be sent; resume the queue to send it.', 'info');
  }

  // At the process's exit: every `released` entry no turn.ended named is retired `interrupted`; a `submitting` entry
  // takes the recovery path; an exit nobody asked for pauses a non-empty queue (Exit policy). The rows are journaled before
  // the returned promise's persist, so the session can call this right before it writes the exit row.
  onProcessExited(reason: ExitKind): Promise<void> {
    this.stoppedTurn = false; // ticket 790: no turn of this process will end
    for (const queueId of [...this.ackTimers.keys()]) this.clearAck(queueId);
    if (!this.loaded) {
      this.exitedUnloaded = true; // the process never finished recovery: the stored queue stays as it was
      return Promise.resolve();
    }
    this.settleAfterExit();
    if (reason === 'crash' || reason === 'unknown') this.provisional = false; // RW1: a bound Stop's pause is the exit's from here
    // only when something is left to hold back: a paused empty queue would silently hold the resumed session's next queue
    if ((reason === 'crash' || reason === 'unknown') && !this.paused && this.entries.length > 0) this.pauseFor('exit'); // C7: through pauseFor
    return this.persist();
  }

  dispose(): void {
    for (const queueId of [...this.ackTimers.keys()]) this.clearAck(queueId);
  }

  // Resolves once no save is in flight, including one a settling save's continuation issued (the session's exit waits
  // on it, so an archive's forget runs after the last write: nothing recreates the state file).
  async settled(): Promise<void> {
    while (this.saving.size > 0) await Promise.allSettled([...this.saving]);
  }

  // ---------------------------------------------------------------------------------------------------------------------

  private settleAfterExit(): void {
    this.started.clear(); // whatever the process started went with it
    // P2-C: each pending steer, each one a hold, a stop or a cancel was withdrawing, and each other steer written and not
    // ended (a `now` steer or a promotion not yet started; at recovery, what an earlier launch left unstated) is abandoned
    // as a row; the claims go too, so a withdrawal answered after the exit gives nothing back
    for (const uuid of new Set([...this.steers.map((s) => s.messageUuid), ...this.withdrawing, ...this.unended])) this.transition('abandon', { messageUuid: uuid });
    this.withdrawing.clear();
    this.unended.clear();
    this.hostSteers.clear(); // the question sheet's C5, M4: the ring went with the process
    this.steers = []; // W1: and so did the engine's queue, pending steers in it
    const uncertain: QueueEntry[] = [];
    const kept: QueueEntry[] = [];
    for (const entry of this.entries) {
      if (entry.state === 'released') {
        this.transition('retire', { queueId: entry.queueId, messageUuid: entry.messageUuid }); // P2-C
        this.interruptedNotice(entry);
      } else if (entry.state === 'submitting') {
        this.transition('uncertain', { queueId: entry.queueId, messageUuid: entry.messageUuid }); // P2-C
        uncertain.push({ ...entry, state: 'queued', messageUuid: null, submittedAt: null, uncertain: true, steer: false });
        this.notice(`queue:uncertain:${entry.queueId}`, 'A message may not have been delivered before the session ended. Check the transcript, then resume the queue to send it or remove it.');
      } else {
        kept.push(entry);
      }
    }
    this.entries = [...uncertain, ...kept];
    if (uncertain.length > 0 && !this.paused) this.pauseFor('uncertain'); // C7: through pauseFor
  }

  // The question sheet's C5, M4: the head considered after the engine ended a frame without a turn, then `settled`
  private releaseThenSettled(): void {
    void this.releaseHead('dropped')
      .catch((error: unknown) => this.log(`release after a drop failed: ${messageOf(error)}`))
      .finally(() => this.deps.settled?.());
  }

  private async releaseHead(trigger: ReleaseTrigger): Promise<void> {
    if (this.releasePaused || this.busy || !this.deps.canWrite()) return;
    const head = this.entries.find((e) => e.state === 'queued');
    if (head) await this.submit(head, trigger);
  }

  // queued → (prepared) → submitting (persisted) → the frame written; true when it reached the pipe. A failed write reverts
  // the entry and pauses the queue with `failReason` (`engine_turn` after an engine-initiated turn, with its held notice).
  private async submit(entry: QueueEntry, trigger: ReleaseTrigger, failReason: 'write_failed' | 'engine_turn' = 'write_failed', interruptPauseVersion?: number): Promise<boolean> {
    if (!this.deps.prepare) return this.write(entry, trigger, failReason, entry.content, interruptPauseVersion);
    // P4-A3: the frame's content first, the entry still queued and the queue busy. A pause, an exit or the entry's removal
    // meanwhile leaves it as it is (queued, or gone; the pause, the exit or the removal saved it) with nothing written and
    // nothing saved here, and a removal lets the next head go; an entry edited meanwhile goes with its new content,
    // unprepared. Whatever the preparation did is kept only if its content reached the pipe (`settle`).
    const from = entry.content;
    let prepared: Prepared = { content: from, settle: () => {} };
    this.preparing = entry;
    try {
      prepared = await this.deps.prepare(from);
    } catch (error) {
      this.log(`submission ${entry.queueId} not prepared: ${messageOf(error)}`);
    } finally {
      this.preparing = null;
    }
    let written = false;
    let usedPrepared = false;
    try {
      if (!this.deps.canWrite() || this.holdsSubmission(interruptPauseVersion)) return false;
      if (entry.state !== 'queued' || !this.entries.includes(entry)) {
        await this.releaseHead(trigger);
        return false;
      }
      // decided once, before the write: an edit whose save then fails puts the old content back during it
      usedPrepared = entry.content === from;
      written = await this.write(entry, trigger, failReason, usedPrepared ? prepared.content : entry.content, interruptPauseVersion);
      return written;
    } finally {
      prepared.settle(written && usedPrepared);
    }
  }

  private holdsSubmission(interruptPauseVersion?: number): boolean {
    return this.releasePaused && (this.pauseReason !== 'interrupt' || interruptPauseVersion !== this.pauseVersion);
  }

  // queued → submitting (persisted) → the frame, `content`, written; true when it reached the pipe.
  private async write(entry: QueueEntry, trigger: ReleaseTrigger, failReason: 'write_failed' | 'engine_turn', content: SendContent, interruptPauseVersion?: number): Promise<boolean> {
    const uuid = randomUUID() as MessageUuid;
    Object.assign(entry, { state: 'submitting', messageUuid: uuid, submittedAt: new Date().toISOString(), uncertain: false });
    const current = () => entry.state === 'submitting' && entry.messageUuid === uuid && this.entries.includes(entry);
    try {
      await this.persist(); // no frame and no announced transition until the submission is durable (M4 review)
    } catch (error) {
      if (current()) {
        this.revert(entry);
        await this.storeFailed(entry, error);
      }
      return false;
    }
    if (!current()) return false; // the process exited during the persist; recovery already took the entry
    if (!this.deps.canWrite() || this.holdsSubmission(interruptPauseVersion)) {
      this.revert(entry);
      await this.persist().catch((error: unknown) => this.log(`revert not saved: ${messageOf(error)}`));
      return false;
    }
    this.journal({ event: 'queue', action: 'release', trigger, queueId: entry.queueId, messageUuid: uuid });
    try {
      await this.deps.write({ type: 'user', uuid, message: { role: 'user', content: personContent(content) }, parent_tool_use_id: null, origin: { kind: 'human' } }, { flushed: () => this.deps.personWrote?.() });
    } catch (error) {
      if (current()) {
        this.log(`submission ${entry.queueId} not written: ${error instanceof Error ? error.message : String(error)}`);
        this.revert(entry);
        if (!this.paused) {
          this.pauseFor(failReason); // C7: through pauseFor
          if (failReason === 'engine_turn') this.heldNotice(entry);
        }
        await this.persist().catch((e: unknown) => this.log(`revert not saved: ${messageOf(e)}`));
      }
      return false;
    }
    if (current()) this.startAck(entry, uuid);
    return true;
  }

  // C7 start: the one place a pause happens, so the reason the state carries is always the one the journal names.
  private pauseFor(reason: PauseReason): void {
    ++this.pauseVersion;
    this.paused = true;
    this.releasePaused = true;
    this.deps.onPauseChange?.(true);
    this.pauseReason = reason;
    this.journal({ event: 'queue', action: 'pause', reason });
  }
  // C7 end

  // Ticket 790: an interrupt pause that holds nothing ends (`stop`'s rule), in memory and journaled; the caller's next
  // save carries it. A queue loaded paused that way, from a state file another launch or build left, ends it too. RW1: so
  // does a provisional one, whatever waits under it, once no withdrawal of its Stops is out. True when it ended.
  private endInterruptPause(): boolean {
    if (!this.loaded || !this.paused || !this.releasePaused || this.pauseReason !== 'interrupt' || this.stopping > 0) return false;
    if (this.provisional) {
      if (this.holding > 0) return false;
    } else {
      if (this.stoppedTurn || this.removing > 0 || this.withdrawing.size > 0 || this.deps.holdsSequence?.()) return false;
      if (this.entries.some((e) => e.state === 'queued' || e.state === 'submitting')) return false; // a submission not yet acknowledged may still be held back
    }
    ++this.pauseVersion;
    this.paused = false;
    this.releasePaused = false;
    this.pauseReason = null;
    this.journal({ event: 'queue', action: 'resume', reason: this.provisional ? 'stop-refused' : 'empty' });
    this.provisional = false;
    this.deps.onPauseChange?.(false);
    return true;
  }

  // P2-C: a `revert` row names the uuid that never reached the engine (a submission or a promotion whose persist or write
  // failed, or whose process stopped being ready before the write).
  private revert(entry: QueueEntry): void {
    this.transition('revert', { queueId: entry.queueId, messageUuid: entry.messageUuid });
    Object.assign(entry, { state: 'queued', messageUuid: null, submittedAt: null, steer: false });
  }

  // A save that did not land (M4 review): the entry stays queued in memory, the queue pauses (`store_failed`) and a
  // warning says so; nothing is announced as durable unless a later save of that state lands.
  private async storeFailed(entry: QueueEntry, error: unknown): Promise<void> {
    this.log(`queue not saved: ${messageOf(error)}`);
    if (!this.paused) this.pauseFor('store_failed'); // C7: through pauseFor
    this.notice(`queue:store_failed:${entry.queueId}`, `A message could not be saved (${messageOf(error)}), so it was not sent and the queue is paused. Resume to try again.`);
    await this.persist().catch(() => {});
  }

  private startAck(entry: QueueEntry, uuid: MessageUuid): void {
    const timer = setTimeout(() => {
      this.ackTimers.delete(entry.queueId);
      if (entry.state === 'submitting' && entry.messageUuid === uuid) {
        this.notice(`queue:unacknowledged:${entry.queueId}`, `The engine has not acknowledged a sent message after ${Math.round((this.deps.ackTimeoutMs ?? ACK_TIMEOUT_MS) / 1000)} s.`);
      }
    }, this.deps.ackTimeoutMs ?? ACK_TIMEOUT_MS);
    (timer as { unref?: () => void }).unref?.();
    this.ackTimers.set(entry.queueId, timer);
  }

  private clearAck(queueId: string): void {
    const timer = this.ackTimers.get(queueId);
    if (timer !== undefined) clearTimeout(timer);
    this.ackTimers.delete(queueId);
  }

  private queued(queueId: string): QueueEntry {
    const entry = this.entries.find((e) => e.queueId === queueId);
    if (!entry) throw new QueueEntryError(`no queued entry ${queueId}`);
    if (entry.state !== 'queued') throw new QueueEntryError(`entry ${queueId} is ${entry.state}, not queued`);
    return entry;
  }

  private checkContent(content: SendContent): void {
    const parsed = SendContentSchema.safeParse(content);
    if (!parsed.success) throw new QueueEntryError(parsed.error.issues[0]?.message ?? 'invalid content');
  }

  private notice(key: string, text: string, level: 'warning' | 'info' = 'warning'): void {
    this.journal({ event: 'notice', level, key, text });
  }

  private journal(frame: Record<string, unknown>): void {
    try {
      this.deps.meta(frame);
    } catch (error) {
      this.log(`${String(frame.event)} row not journaled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // P2-C start (2026-10-09; the P2-C document, Design §6's row table): one row of a prompt's transition, journaled before
  // the persist that publishes its effect. The ids are the ones the row names; a drop carries the lifecycle that dropped it.
  private transition(action: QueueTransitionAction, ids: { queueId?: string; messageUuid?: MessageUuid | null; reason?: QueueDropReason }): void {
    this.journal({ event: 'queue', action, ...ids });
  }
  // P2-C end

  // Saved through the store, then announced with what was saved; a failed save rejects and announces nothing. P2-C:
  // `saved` runs once the save landed and before the announcement (a row for a change a failed save would undo).
  private async persist(saved?: () => void): Promise<void> {
    const snapshot = this.state;
    const save = this.deps.store.saveQueue(this.deps.appSessionId, snapshot);
    this.saving.add(save);
    const done = () => void this.saving.delete(save);
    save.then(done, done);
    await save;
    saved?.();
    try {
      this.deps.onChange(snapshot);
    } catch (error) {
      this.log(`queue listener failed: ${messageOf(error)}`);
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
