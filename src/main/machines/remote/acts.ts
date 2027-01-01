// The RL2 link's acts (P5 O7 M1, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Acts"; RL4, RL §4.7): one
// entry per opId, from the action's building to its outcome. Main builds every action from typed fields and the session's
// identity; a step-up goes only through the session's signer (RL §5.6).
//
// - Nothing a person pressed goes by itself once its machine was away past GRACE_MS of the press (the owner's rule): the
//   act goes on a channel that came back by then, or that stood all along, else it resolves `refused offline` and is never
//   sent. So for every act, unless its caller says that it may go `late`, and why. A person's confirmation is a press of its own;
//   a signature nobody was asked for isn't.
// - Sent only within ACT_FRESH_MS of its creation or its confirmation in any case (its machine takes none older), and
//   never after the caller's own `sendBy` (P5 O7 M2: a send's pending budget, which a resume may have spent most of).
// - An act is *ambiguous* once a transmission of it may have reached its executing side without its answer reaching the
//   link: its channel was lost after it went and before a terminal answer, or ACK_TIMEOUT_MS passed. The endpoint checks
//   freshness, grade and lane B's context before the executor's ledger, and a closed ledger refuses before it looks the
//   id up, so while an act is ambiguous no refusal settles it (an `ack refused` or a `done {state: 'refused'}`): it is
//   queried, and only the executor's ledger, through `queried`, settles it.
// - RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md): once a copy may have left this Mac, it is only asked
//   about. A second copy under the same opId is safe only while the ledger it meets is the one that would hold the first.
// - RW6: each executing side's ledger has a name, which the endpoint tells (`ledgers`) and an act notes as it goes. A
//   `not-received` tombstones the op, and from the ledger noted it settles `not-sent`; from another, or one unnamed where
//   one was noted (or the other way round), it settles `unknown other-ledger`, since the ledger that would know is gone.
//   A machine that names none is taken at its word, as before.
// - RW6: with that proof, within FOLLOW_MS of its press (a transfer part already on its way: of the loss of its
//   channel, not time moving bytes), an act goes once more by itself, as a new operation (a new
//   opId, so `ActHandle.opId` changes) under the same handle: a short drop that lost the copy loses nothing. Never a
//   signed act (its signature covers the opId), one bound to a channel, or a Stop or an answer (NEVER_FOLLOWS), which
//   the person makes again themselves.
// - RW6: `unknown unwritten`, the machine ran it and could not write down what came of it, is final: no ledger will say
//   more. So is a failure of sminos's that may have run (`mayHaveRun`), settled `unknown unconfirmed`.
// - RW6's third delivery: an act that says what is written before a copy of it goes (`leaving`: a message's record on this
//   Mac's disk) goes only once that is written, each copy anew, the following one too; one that can't be written sends
//   nothing. `withdraw` takes back an act no copy of which went, and is judged in the step in which a copy would go, so of
//   a Cancel and a copy going out one wins.
//   `open`, where given, is asked in that same step, before every copy: what held as the act was made may not any more.
// - RW6: a Stop, an answer and (RW9 F3) a file's save go `atOnce`: on the channel they were made on or not at all (refused `offline`). What a person
//   saw as they pressed may not stand when the next channel comes. One a copy of which went is asked about as any other.
// - `if-asked` signs after an `ack refused {reason: 'step-up'}` on an act that is not ambiguous, and sends again under the
//   same opId: an act the endpoint refused is claimed nowhere, so the id runs once.
// - A `queried {state: 'refused'}` without an outcome is the endpoint's authorization of the asker: `unavailable` (it could
//   not be answered now) is asked again on the query backoff; any other reason resolves `unknown {reason}`.
// - An act unsettled OP_HORIZON_S after its creation resolves `unknown expired` (a copy went out) or `refused expired`,
//   whether or not a channel is current: the ledger no longer answers for it.
// - Pending acts live in memory: an app quit forgets them, while the machine's ledger keeps each result for a day.
// - P5 O7 M2: what the peer could not read never goes. An act or a query for an executor the current channel's peer did
//   not list in `h2` (capabilities.ts) is refused `not-offered` while no copy of it went out, and left `unknown
//   not-offered` once one did (it can't be asked after); and an act whose sealed form would be over the channel's message
//   limit is refused `too-large`, checked as built (before a person is asked to confirm it) and as signed.
// - P5 O7 M5a: an act's `args` that carry bytes (./bytes.ts) are sealed in json-bytes' tagged form, and go only to a peer
//   that lists `rl2.bytes` (else `not-offered`, as an executor it doesn't read); an act may name a capability its peer must
//   list (`requires`: an artifact write's `rl2.artifacts`), judged the same way at each transmission; and a result from a
//   peer that lists `rl2.bytes` is read back from the tagged form.
// - P5 O8 M6b: several step-up acts under one confirmation (`actMany`, a Share sheet's save). Each is built and checked
//   as `act` builds it, all are signed at once (the step-up sheet lists them all), and each is then entered and sent only
//   when its caller says (`SignedAct.send`), so a caller sends them in its order and stops at a failure. A signed act's
//   window runs from the confirmation; one sent past it is refused `stale`, never sent.
// - RW1's delayed controls (an answer bound to its request, a Stop bound to its turn), RW9 F6's start in an open folder, and RW10 G2's press that starts a session: a capability in COPY_ONLY names an
//   act or a field of its args that an older peer can't read, and nothing of its ledger. It is judged at every copy (the
//   first, a following one's), but a query, which carries only the opId to the same executor, goes without it: an act a
//   copy of which went out before its peer rolled back is asked about there, and settled by that executor's ledger alone.
import { SPACE_WRITES } from '@shared/ipc/names/spaces';
import { base64urlEncode, isAction, MESSAGE_MAX_BYTES, NONCE_BYTES, OP_HORIZON_S, type Action, type ActionContext, type DeviceMessage, type EndpointMessage, type Executor, type LedgersMessage, type RefusalReason, type RequestDigest, type SendAs } from '../../../../apps/org-protocol/src/index.ts';
import type { MachineRef } from '@shared/machine/ref';
import type { SignedIn } from '../../org/session';
import { fromWire, needsCodec, toWire } from '@shared/host/json-bytes';
import { BYTES_CAPABILITY } from './bytes';
import { LEDGER_NAMES_CAPABILITY, peerTakesExecutor } from './capabilities';
import { REQUEST_BOUND_ANSWER_CAPABILITY, TURN_BOUND_STOP_CAPABILITY } from '@shared/ipc/schema/session';
import { TERMINAL_MEDIA_CAPABILITY } from '@shared/ipc/schema/lane-a';
import { ADD_DIRECTORY_CAPABILITY, COMPOSER_ACTS_CAPABILITY, FOLDER_STARTS_CAPABILITY, RUN_ACTS_CAPABILITY, SAVE_PARTS_CAPABILITY, SHEET_PICTURES_CAPABILITY, SIDE_THREADS_CAPABILITY, WORKTREE_FORK_CAPABILITY, DELETE_CONVERSATION_CAPABILITY, REMOVE_WORKTREE_CAPABILITY } from '@shared/ipc/remote-unavailable'; // RW9 F6, RW10 G10
import { WAITED_SENDS_CAPABILITY } from '@shared/sessions/waited';
import { PRESSED_WAKES_CAPABILITY, TERMINAL_WAKES_CAPABILITY, TERMINAL_WAKING_SEND } from '@shared/sessions/waking';
import { GRACE_MS } from '@shared/intent/words';
import { SWAP_MS, type RemoteTiming } from './timing';

export interface ActRequest {
  /** An offered name: a registry command, 'sminos.<rpc>', 'endpoint.grant' | 'endpoint.state', O8's 'record.*'. */
  action: string;
  /** The bare target: lane B's appSessionId, lane A's engine session id (lane A also names it in args.session). */
  session?: string;
  /** Mandatory with `session` (RL4). */
  context?: ActionContext;
  args: unknown;
  requestDigest?: RequestDigest;
  /** Default 'if-asked'. */
  stepUp?: 'required' | 'if-asked' | 'never';
  /** Default by name: 'sminos.' → 'sminos', 'endpoint.' → 'endpoint', else 'engine-host'. */
  executor?: Executor;
  /** Epoch ms past which no copy goes out, inside ACT_FRESH_MS (P5 O7 M2: the caller's bound). */
  sendBy?: number;
  /** RW6: epoch ms of the person's press, where the act was made later (it waited its turn); absent: as the act is made. */
  pressedAt?: number;
  /**
   * It may still go when its machine was away for longer than GRACE_MS: nobody pressed it, or it is as good then as now,
   * or its maker holds it to its time itself. Each caller says which.
   */
  late?: true;
  /** P5 O7 M5a: a capability the peer must list for the act to go (an artifact write's `rl2.artifacts`); `not-offered` else. */
  requires?: string;
  /**
   * P5 O7 M5c: an act that names what only one channel holds (a page's lease) goes only on the channel current when it was
   * made: refused `offline` with none current, or once that channel ends before a copy went out; one a copy of which went
   * out settles `unknown` (`channel-lost`) at that channel's end, never asked about on the next one.
   */
  oneChannel?: true;
  /** RW6: goes on the channel current when it was made, or is refused `offline`; a copy that went is asked about on any (`oneChannel` never is). */
  atOnce?: true;
  /** RW6: whether it may still go, asked synchronously as each copy would; false settles it `refused withdrawn`. */
  open?(): boolean;
  /** RW6: awaited before each copy goes, `op` the operation it goes as; a rejection sends nothing (`unrecorded`). */
  leaving?(op: LeavingOp): Promise<void>;
  /** RW6: the ledger a copy of `op` went under, where it isn't the one `leaving` was told. */
  noted?(op: LeavingOp): void;
}
/** RW6: the operation a copy goes as, and the executing side's ledger as this link knows it (null: it names none). */
export type LeavingOp = { opId: string; opCreated: string; executor: Executor; ledger: string | null };
/** P5 O8 M6b: one act of a batch, signed under the batch's one confirmation; `send` enters it in the table, once. */
export interface SignedAct {
  readonly opId: string;
  send(): ActHandle;
}
/** P5 O8 M6b: a batch signed (its acts in the order asked), or why nothing was asked or signed. */
export type ActManyResult = { ok: true; acts: SignedAct[] } | { ok: false; reason: 'removed' | 'closed' | 'offline' | 'malformed' | 'too-large' | 'step-up-cancelled' };
/** waiting: not yet on a channel; unknown: lost track, querying. */
export type ActProgress = 'waiting' | 'sent' | 'accepted' | 'unknown';
export type ActOutcome =
  | { state: 'done'; result: unknown } // it ran
  | { state: 'failed'; error: unknown } // it was tried and failed
  | { state: 'refused'; reason: RefusalReason | 'offline' | 'step-up-cancelled' | string } // nothing ran (the endpoint's, the executor's or the link's word)
  | { state: 'not-sent' } // the ledger that would hold it said not-received: tombstoned; nothing ran or will
  | { state: 'unknown'; reason: 'expired' | 'grade' | 'class' | 'removed' | 'closed' | 'other-ledger' | 'unwritten' | 'unconfirmed' | string }; // final, outcome unknown
export interface ActHandle {
  /** The operation out for it now: another one once the act went again by itself (the module's header), so read as it is used. */
  readonly opId: string;
  readonly opCreated: string;
  progress(): ActProgress;
  onProgress(listener: (progress: ActProgress) => void): () => void;
  /** RW6: takes the act back (`refused withdrawn`); false once a copy of it may have gone, or it settled. Optional, as the handles that stand in for one in tests have none. */
  withdraw?(): boolean;
  /** Never rejects. */
  readonly outcome: Promise<ActOutcome>;
}

export interface ActTableDeps {
  machine: MachineRef;
  /** The session's signed-in state when an act is built and signed; null signed out. */
  signedIn(): SignedIn | null;
  /** Sends on the current channel; false when none is current. */
  send(message: DeviceMessage, as?: SendAs): boolean;
  /** RW7: whether something of `flow` still waits to go on the current channel (a large act takes its turn). */
  waits?(flow: string): boolean;
  /** Whether a channel is current (the link `up`, or within its grace on a fresh channel). */
  current(): boolean;
  /** The capabilities the current channel's peer listed in `h2`; null while none is current. */
  peerCapabilities(): readonly string[] | null;
  timing: RemoteTiming;
  now(): number;
  /** An act settled, or was given to the ledger to answer for (link.ts: a move by choice waits for the last one). */
  eased?(): void;
  log(line: string): void;
}

/** An act as built, before its table entry: its creation (ms) and whether its args are sealed in the tagged form. */
type Built = { action: Action; createdAt: number; tagged: boolean };

type Entry = {
  opId: string;
  opCreated: string;
  executor: Executor;
  /** P5 O7 M5a: what the peer must list beyond the executor's capability: `requires`, and `rl2.bytes` for tagged args. */
  needs: string[];
  /** Of `needs`, what only a copy of the act carries (COPY_ONLY): not asked of a query's peer. */
  copyOnly: string[];
  /** P5 O7 M5c: `ActRequest.oneChannel`; `strayed` once the channel it, or an `atOnce` one, was made on ended. */
  oneChannel: boolean;
  /** RW6: `ActRequest.atOnce`. */
  atOnce: boolean;
  strayed: boolean;
  mode: 'required' | 'if-asked' | 'never';
  /** The act as built, or as signed; a send stamps `created` on an unsigned one. */
  action: Action;
  signed: boolean;
  signing: boolean;
  /** RW6: `ActRequest.leaving` and `noted`; `writing` while the write is out, `written` the op it was written for, and the ledger's name with it. */
  leaving: ((op: LeavingOp) => Promise<void>) | null;
  noted: ((op: LeavingOp) => void) | null;
  open: (() => boolean) | null;
  writing: boolean;
  written: { opId: string; ledger: string | null } | null;
  /** When its send window began: its creation, or its signature. */
  windowFrom: number;
  /** When its machine must be back for it to go by itself (the header's rule). */
  backBy: number;
  /** The grace for a new operation, separate from a caller's hard deadline. */
  followBy: number;
  following: boolean;
  /** The caller's end of the window (`ActRequest.sendBy`), if any. */
  sendBy: number | null;
  /** A copy went out with no definitive answer since: it may run. */
  outstanding: boolean;
  /** A copy may have reached the executing side without its answer reaching the link. */
  ambiguous: boolean;
  acked: boolean;
  /** RW6: the executing side's ledger as this table knew its name when the act went; null: none known. */
  ledger: string | null;
  /** A copy went out on the current channel, and neither its answer nor the ledger's word on it has come. */
  here: boolean;
  /** A query is out on the current channel. */
  querying: boolean;
  queryAttempt: number;
  progress: ActProgress;
  listeners: Set<(progress: ActProgress) => void>;
  timers: Set<ReturnType<typeof setTimeout>>;
  /** At OP_HORIZON_S past its creation, whatever the channel: no ledger answers for it after. */
  horizon: ReturnType<typeof setTimeout> | null;
  settled: boolean;
  resolve(outcome: ActOutcome): void;
};

const random = (bytes: number) => base64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const encoder = new TextEncoder();
/** `requires` that name a field of the act's args alone (the module's header): required of each copy, never of a query. */
const COPY_ONLY: ReadonlySet<string> = new Set([REQUEST_BOUND_ANSWER_CAPABILITY, TURN_BOUND_STOP_CAPABILITY, WAITED_SENDS_CAPABILITY, FOLDER_STARTS_CAPABILITY, SAVE_PARTS_CAPABILITY, SHEET_PICTURES_CAPABILITY, TERMINAL_MEDIA_CAPABILITY, PRESSED_WAKES_CAPABILITY, RUN_ACTS_CAPABILITY, TERMINAL_WAKES_CAPABILITY, COMPOSER_ACTS_CAPABILITY, ADD_DIRECTORY_CAPABILITY, WORKTREE_FORK_CAPABILITY, DELETE_CONVERSATION_CAPABILITY, REMOVE_WORKTREE_CAPABILITY, SIDE_THREADS_CAPABILITY]);
/** No answer may wait for a first channel, nor follow a lost one automatically. */
export const ANSWER_ACTS: ReadonlySet<string> = new Set(['session.answer', 'session.ui.answer', 'maws.ask.answer', 'maws.pane.answer', 'projects.act.answer', 'sheet.put', 'sminos.answer', 'sminos.decide', 'sminos.dismiss']);
/** RW6: every Stop and every answer, which go again only when a person makes them again; and a message that waited, whose record says when it goes again. */
const NEVER_FOLLOWS: ReadonlySet<string> = new Set([
  ...SPACE_WRITES, 'mods.setSessionOverride',
  ...['session.interrupt', 'session.stop', 'session.stopTask', 'session.steer.sendNow', 'sminos.interrupt', 'sminos.stop-agent', 'sminos.stop-task'],
  ...ANSWER_ACTS,
  'session.send.waited', 'session.delete', 'session.worktree.remove', 'session.bash', 'session.memoryAppend',
  TERMINAL_WAKING_SEND, // A wake may already have started the session. Ask about that operation, never create another.
  'machine.restart', // RW11 H5: what stops was read before it, and may be other things by now
  'machine.customize', // RW10 G11: made from a look
]);
/**
 * RW6: whether a failure sminos reports may have run all the same: its own word for that (`unconfirmed`), a run its restart
 * cut (`interrupted`), and from one that names no ledger, `failed` and `refused-delivery`, which it says of a refusal and of
 * a lost answer or a broken delivery alike.
 */
const mayHaveRun = (error: unknown, named: boolean): boolean => {
  const code = isObject(error) ? error.code : undefined;
  return code === 'unconfirmed' || code === 'interrupted' || ((code === 'failed' || code === 'refused-delivery') && !named);
};
/** File bytes, including a final part that commits them. Not history (also bulk), nor a message after the files. */
const TRANSFER_PARTS: ReadonlySet<string> = new Set([
  'sheet.uploadPart', 'endpoint.mediaPart', 'machine.customizePart', 'sminos.mediaCommit',
  'files.upload', 'files.writePart', 'files.writeOutsidePart', 'folder.writePart',
]);
/** RW7: how often an act that waits its turn on the channel is looked at. */
const WAITS_POLL_MS = 500;
/**
 * RW7 (X6): how an act goes on a paced channel, and a query of it, which must never pass it (the ledger would answer that
 * it was not received, and refuse it when it came). A session's acts keep their order, large or small; an upload's part
 * is its own flow, and bulk.
 */
const sendAs = ({ action, opId }: Entry): SendAs => {
  // A short prompt must not pass a large paste, nor make a live send wait behind it.
  if (action?.action === 'session.history.append') return { flow: `history:${action.args.conversation as string}`, as: 'bulk' };
  if (action === null || TRANSFER_PARTS.has(action.action)) return { flow: `act:${opId}`, as: 'bulk' }; // null: asked about, never sent from here
  return { flow: `act:${action.session ?? ''}`, as: 'live' };
};

/** Whether the channel would carry the act: its `act` message, as `Channel.send` measures it, within the message limit. */
const fits = (action: Action) => encoder.encode(JSON.stringify({ t: 'act', action })).length <= MESSAGE_MAX_BYTES;

export const executorOf = (name: string): Executor => (name.startsWith('sminos.') ? 'sminos' : name.startsWith('endpoint.') ? 'endpoint' : 'engine-host');

/** A terminal outcome in the executing side's words (`done`'s, a query's), or null for one that is not terminal. */
function terminalOf(outcome: unknown): ActOutcome | null {
  if (!isObject(outcome)) return null;
  if (outcome.state === 'done') return { state: 'done', result: outcome.result };
  if (outcome.state === 'failed') return { state: 'failed', error: outcome.error };
  if (outcome.state === 'refused') return { state: 'refused', reason: typeof outcome.reason === 'string' ? outcome.reason : 'refused' };
  return null;
}

/** What `onCurrent` wrote on the new channel: its messages, acts and queries alike, and their UTF-8 JSON bytes. */
export type ActsWritten = { messages: number; bytes: number };

export class ActTable {
  readonly #entries = new Map<string, Entry>();
  /** RW6: each executing side's ledger by name, as the machine last told it; none from one that tells none. */
  readonly #ledgers = new Map<Executor, string>();
  /** RW6: the executing sides the current channel's endpoint has told of. */
  readonly #toldHere = new Set<Executor>();
  readonly #deps: ActTableDeps;
  /** RW6: under which ledger an op settled `unknown` went, for its `requery`. */
  readonly #noted = new Map<string, string>();
  /** While `onCurrent` runs: what it has written so far. */
  #written: ActsWritten | null = null;
  /** When the last absence of the machine ended, and when the one that stands began. */
  #backAt = -Infinity;
  #lostAt: number | null = null;

  constructor(deps: ActTableDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#entries.size;
  }

  /**
   * Whether the current channel's end would take something from an act: the answer of a copy that went out on it, or
   * anything of an act bound to it. An act the ledger said it holds is asked about on any channel.
   */
  get busy(): boolean {
    return [...this.#entries.values()].some((entry) => entry.oneChannel || entry.here || (entry.atOnce && !entry.outstanding));
  }

  /** A new act; `ended` names the link's permanent end (`removed`, `closed`) when it holds one. */
  act(request: ActRequest, ended: 'removed' | 'closed' | null): ActHandle {
    const signedIn = this.#deps.signedIn();
    const { entry, handle } = this.#enter(request, this.#build(request, signedIn));
    // Refused locally, as the endpoint would refuse it: a session without its context, a shape it would not read (which
    // would close the channel), or a link already ended.
    const refusal = ended ?? (signedIn === null ? 'offline' : this.#unsendable(request, entry.action));
    if (refusal !== null) this.#settle(entry, { state: 'refused', reason: refusal });
    else if (entry.mode === 'required') void this.#sign(entry);
    else this.#trySend(entry);
    this.#armHorizon(entry);
    return handle;
  }

  /**
   * P5 O8 M6b: several step-up acts under one confirmation (the module's header). Each is built and judged as `act` does
   * before anyone is asked, and any refusal refuses the batch; then all are signed at once, whatever their `stepUp`.
   * `ended` is read again at each act's send.
   */
  async actMany(requests: readonly ActRequest[], ended: () => 'removed' | 'closed' | null): Promise<ActManyResult> {
    const end = ended();
    if (end !== null) return { ok: false, reason: end };
    const signedIn = this.#deps.signedIn();
    if (signedIn === null) return { ok: false, reason: 'offline' };
    if (requests.length === 0) return { ok: false, reason: 'malformed' };
    const built = requests.map((request) => this.#build(request, signedIn));
    for (let i = 0; i < built.length; i++) {
      const refusal = this.#unsendable(requests[i], built[i].action);
      if (refusal !== null) return { ok: false, reason: refusal };
    }
    let result: Awaited<ReturnType<SignedIn['stepUp']['signActions']>>;
    try {
      result = await signedIn.stepUp.signActions(built.map(({ action: a }) => ({ machine: a.machine, action: a.action, args: a.args, session: a.session, context: a.context, requestDigest: a.requestDigest, opId: a.opId, opCreated: a.opCreated })));
    } catch {
      result = { ok: false, reason: 'failed' };
    }
    if (!result.ok) return { ok: false, reason: result.reason === 'malformed' ? 'malformed' : 'step-up-cancelled' };
    const actions = result.actions;
    if (actions.length !== built.length || actions.some((a, i) => a.opId !== built[i].action.opId || a.opCreated !== built[i].action.opCreated)) return { ok: false, reason: 'malformed' };
    if (actions.some((a) => !fits(a))) return { ok: false, reason: 'too-large' };
    const signedAt = this.#deps.now();
    return {
      ok: true,
      acts: requests.map((request, i) => {
        let handle: ActHandle | null = null;
        return {
          opId: actions[i].opId,
          send: () => (handle ??= this.#sendSigned(request, built[i], actions[i], signedAt, result.confirmedAt, ended())),
        };
      }),
    };
  }

  /** A batch's signed act entered and sent: refused if its link ended, signed out, or its window has passed. */
  #sendSigned(request: ActRequest, built: Built, action: Action, signedAt: number, confirmedAt: number | undefined, ended: 'removed' | 'closed' | null): ActHandle {
    const { entry, handle } = this.#enter(request, built);
    entry.mode = 'required';
    entry.action = action;
    entry.signed = true;
    this.#signedAt(entry, signedAt, confirmedAt);
    if (ended !== null) this.#settle(entry, { state: 'refused', reason: ended });
    else if (this.#deps.signedIn() === null) this.#settle(entry, { state: 'refused', reason: 'offline' });
    else if (!this.#inWindow(entry)) this.#settle(entry, { state: 'refused', reason: 'stale' });
    else this.#trySend(entry);
    this.#armHorizon(entry);
    return handle;
  }

  /** The act a request names, from the session's identity: its opId and creation now, its args sealed as the peer reads them. */
  #build(request: ActRequest, signedIn: SignedIn | null): Built {
    const createdAt = this.#deps.now();
    const opCreated = new Date(createdAt).toISOString();
    const tagged = needsCodec(request.args);
    const action = {
      v: 1,
      org: signedIn?.identity.org ?? '',
      machine: this.#deps.machine,
      device: signedIn?.identity.device ?? '',
      opId: random(16),
      opCreated,
      action: request.action,
      ...(request.session === undefined ? {} : { session: request.session }),
      ...(request.context === undefined ? {} : { context: request.context }),
      args: tagged ? toWire(request.args) : request.args,
      ...(request.requestDigest === undefined ? {} : { requestDigest: request.requestDigest }),
      nonce: random(NONCE_BYTES),
      created: opCreated,
    } as Action;
    return { action, createdAt, tagged };
  }

  /** Why the endpoint would refuse the act as built, before anything is sent or asked: a session without its context, a shape it would not read (which would close the channel), or a size past the message limit; else null. */
  #unsendable(request: ActRequest, action: Action): 'malformed' | 'too-large' | null {
    if ((request.session !== undefined && request.context === undefined) || !isAction(action)) return 'malformed';
    return fits(action) ? null : 'too-large';
  }

  /** The table's entry for a built act, and its caller's handle. */
  #enter(request: ActRequest, built: Built): { entry: Entry; handle: ActHandle } {
    const { action, createdAt, tagged } = built;
    const atOnce = request.atOnce === true || ANSWER_ACTS.has(request.action);
    let resolve!: (outcome: ActOutcome) => void;
    const outcome = new Promise<ActOutcome>((done) => (resolve = done));
    const entry: Entry = {
      opId: action.opId,
      opCreated: action.opCreated,
      executor: request.executor ?? executorOf(request.action),
      needs: [...(request.requires === undefined ? [] : [request.requires]), ...(tagged ? [BYTES_CAPABILITY] : [])],
      copyOnly: request.requires !== undefined && COPY_ONLY.has(request.requires) ? [request.requires] : [],
      oneChannel: request.oneChannel === true,
      atOnce,
      strayed: (request.oneChannel === true || atOnce) && !this.#deps.current(),
      mode: request.stepUp ?? 'if-asked',
      action,
      signed: false,
      signing: false,
      leaving: request.leaving ?? null,
      noted: request.noted ?? null,
      open: request.open ?? null,
      writing: false,
      written: null,
      windowFrom: createdAt,
      backBy: request.late === true ? Infinity : (request.pressedAt ?? createdAt) + GRACE_MS,
      followBy: (request.pressedAt ?? createdAt) + this.#deps.timing.FOLLOW_MS,
      following: false,
      sendBy: request.sendBy ?? null,
      outstanding: false,
      ambiguous: false,
      acked: false,
      ledger: null,
      here: false,
      querying: false,
      queryAttempt: 0,
      progress: 'waiting',
      listeners: new Set(),
      timers: new Set(),
      horizon: null,
      settled: false,
      resolve,
    };
    const handle: ActHandle = {
      get opId() {
        return entry.opId;
      },
      get opCreated() {
        return entry.opCreated;
      },
      progress: () => entry.progress,
      onProgress(listener) {
        entry.listeners.add(listener);
        return () => void entry.listeners.delete(listener);
      },
      withdraw: () => {
        if (entry.settled || entry.outstanding) return false;
        this.#settle(entry, { state: 'refused', reason: 'withdrawn' });
        return true;
      },
      outcome,
    };
    this.#entries.set(entry.opId, entry);
    return { entry, handle };
  }

  /** Past the horizon the executor's ledger no longer answers (`#query`), and a lost channel may never come back to ask. */
  #armHorizon(entry: Entry): void {
    if (entry.settled) return;
    entry.horizon = setTimeout(
      () => this.#settle(entry, entry.outstanding ? { state: 'unknown', reason: 'expired' } : { state: 'refused', reason: 'expired' }),
      Date.parse(entry.opCreated) + OP_HORIZON_S * 1000 + 1 - this.#deps.now(),
    );
    entry.horizon.unref?.();
  }

  /**
   * P5 O7 M4 (the architect's ruling on a spawn that answered `unknown`): the executing side's ledger asked again about an
   * op this table settled `unknown`, which may still have run and whose ledger may since record its outcome. A handle on
   * that answer: only `query` is sent, never the act; past the op's horizon no ledger answers, so it settles `unknown`
   * (`expired`) at once. RW6: `ledger`, the name its caller kept with the op, where this table is of a later run.
   */
  requery(op: { opId: string; opCreated: string; executor: Executor; ledger?: string | null }, ended: 'removed' | 'closed' | null): ActHandle {
    let resolve!: (outcome: ActOutcome) => void;
    const outcome = new Promise<ActOutcome>((done) => (resolve = done));
    const entry: Entry = {
      opId: op.opId,
      opCreated: op.opCreated,
      executor: op.executor,
      needs: [],
      copyOnly: [],
      oneChannel: false,
      atOnce: false,
      strayed: false,
      mode: 'never',
      action: null as unknown as Action, // never sent: `signed`, `outstanding` and `acked` keep every path to a query
      signed: true,
      signing: false,
      leaving: null,
      noted: null,
      open: null,
      writing: false,
      written: null,
      windowFrom: this.#deps.now(),
      backBy: 0,
      followBy: 0,
      following: false,
      sendBy: null,
      outstanding: true,
      ambiguous: true,
      acked: true,
      ledger: op.ledger !== undefined ? op.ledger : (this.#noted.get(op.opId) ?? null),
      here: false,
      querying: false,
      queryAttempt: 0,
      progress: 'unknown',
      listeners: new Set(),
      timers: new Set(),
      horizon: null,
      settled: false,
      resolve,
    };
    const handle: ActHandle = {
      opId: op.opId,
      opCreated: op.opCreated,
      progress: () => entry.progress,
      onProgress(listener) {
        entry.listeners.add(listener);
        return () => void entry.listeners.delete(listener);
      },
      withdraw: () => false,
      outcome,
    };
    const held = this.#entries.get(op.opId);
    if (held !== undefined) {
      // still out here (sent, or asked again already): its own outcome, shared
      const first = held.resolve;
      let also!: (outcome: ActOutcome) => void;
      const shared = new Promise<ActOutcome>((done) => (also = done));
      held.resolve = (settled) => (first(settled), also(settled));
      return { ...handle, progress: () => held.progress, onProgress: (listener) => (held.listeners.add(listener), () => void held.listeners.delete(listener)), outcome: shared };
    }
    this.#entries.set(op.opId, entry);
    if (ended !== null) {
      this.#settle(entry, { state: 'unknown', reason: ended });
      return handle;
    }
    this.#query(entry); // settles `expired` past the horizon
    if (!entry.settled) {
      entry.horizon = setTimeout(() => this.#settle(entry, { state: 'unknown', reason: 'expired' }), Date.parse(op.opCreated) + OP_HORIZON_S * 1000 + 1 - this.#deps.now());
      entry.horizon.unref?.();
    }
    return handle;
  }

  /**
   * A channel became current: every unsettled act is sent or queried on it. P5 O15 M2b §F: answers what that
   * wrote, since the link writes the subscriptions after it and the wake's bound holds only while it is small.
   */
  onCurrent(): ActsWritten {
    const now = this.#deps.now();
    if (this.#lostAt === null || now - this.#lostAt > SWAP_MS) this.#backAt = now;
    this.#lostAt = null;
    const written: ActsWritten = { messages: 0, bytes: 0 };
    this.#written = written;
    this.#toldHere.clear();
    if (this.#deps.peerCapabilities()?.includes(LEDGER_NAMES_CAPABILITY) !== true) this.#ledgers.clear(); // an older build: its word as it is
    try {
      for (const entry of [...this.#entries.values()]) {
        if (entry.settled || entry.signing) continue;
        if (!entry.outstanding) this.#trySend(entry);
        else this.#query(entry);
      }
    } finally {
      this.#written = null;
    }
    return written;
  }

  /** One message on the current channel, counted while `onCurrent` runs. */
  #send(message: DeviceMessage, entry: Entry): boolean {
    const sent = this.#deps.send(message, sendAs(entry));
    if (sent && this.#written !== null) {
      this.#written.messages += 1;
      this.#written.bytes += Buffer.byteLength(JSON.stringify(message), 'utf8');
    }
    return sent;
  }

  /** A long sleep is an absence, and ends transfers, even if the old channel lives on. An
   * outstanding operation still needs its answer, never another copy. */
  slept(): void {
    this.#backAt = this.#deps.now();
    for (const entry of this.#entries.values()) {
      if (TRANSFER_PARTS.has(entry.action?.action)) entry.sendBy = 0;
    }
  }

  /** The current channel was lost: every act a copy of which went out on it is ambiguous. */
  onLost(): void {
    this.#lostAt = this.#deps.now();
    for (const entry of this.#entries.values()) {
      if (entry.settled) continue;
      entry.querying = false;
      // A fresh operation is possible only for a part that actually went. Losing
      // a query or an unsent copy cannot extend the grace.
      if (entry.here && TRANSFER_PARTS.has(entry.action.action)) {
        entry.windowFrom = this.#deps.now();
        entry.followBy = entry.windowFrom + this.#deps.timing.FOLLOW_MS;
        entry.backBy = entry.windowFrom + GRACE_MS;
      }
      entry.here = false;
      this.#clearTimers(entry);
      if (entry.oneChannel || entry.atOnce) entry.strayed = true;
      // P5 O7 M5c (the review's finding 2): a copy of a channel-bound act went out on the channel that ended: its caller
      // hears at once that it may have run, and nothing of it goes to, or is asked of, the next channel
      if (entry.oneChannel && entry.outstanding) {
        this.#settle(entry, { state: 'unknown', reason: 'channel-lost' });
        continue;
      }
      if (entry.outstanding) {
        entry.ambiguous = true;
        this.#progress(entry, 'unknown');
      } else if (entry.strayed && !entry.signing) this.#settle(entry, { state: 'refused', reason: 'offline' });
      else if (!entry.signing) this.#armWindow(entry);
    }
  }

  /** The link ended for good: an act no copy of which may have run is refused, the rest unknown. */
  close(reason: 'removed' | 'closed'): void {
    for (const entry of [...this.#entries.values()]) this.#settle(entry, entry.outstanding ? { state: 'unknown', reason } : { state: 'refused', reason });
  }

  /** An `ack`, `done` or `queried` from the current channel. */
  receive(message: EndpointMessage): void {
    if (message.t !== 'ack' && message.t !== 'done' && message.t !== 'queried') return;
    const entry = this.#entries.get(message.opId);
    if (entry === undefined || entry.settled) return;
    if (message.t === 'ack') return this.#ack(entry, message.state === 'accepted' ? null : message.reason);
    if (message.t === 'done') return this.#done(entry, this.#read(message.outcome));
    this.#queried(entry, message.state, this.#read(message.outcome), message.reason, message.ledger ?? null);
  }

  /**
   * RW6: the endpoint told its ledgers' names (null: one that has none now). An act that went on this channel before the
   * first word of its ledger here takes the name now: nothing else can have claimed it.
   */
  told(names: LedgersMessage['names']): void {
    for (const [executor, name] of Object.entries(names) as [Executor, string | null][]) {
      if (name === null) this.#ledgers.delete(executor);
      else {
        for (const entry of this.#toldHere.has(executor) ? [] : this.#entries.values()) {
          if (!entry.here || entry.executor !== executor || entry.ledger !== null) continue;
          entry.ledger = name;
          this.#note(entry);
        }
        this.#ledgers.set(executor, name);
      }
      this.#toldHere.add(executor);
    }
  }

  /** RW6: the name of an executing side's ledger as the current channel told it, null for none. */
  ledger(executor: Executor): string | null {
    return this.#toldHere.has(executor) ? (this.#ledgers.get(executor) ?? null) : null;
  }

  /** An outcome settled: sminos's failure that may have run as what it is, unknown (the module's header). */
  #outcome(entry: Entry, outcome: ActOutcome): void {
    const unsure = entry.executor === 'sminos' && outcome.state === 'failed' && mayHaveRun(outcome.error, this.#ledgers.has('sminos'));
    this.#settle(entry, unsure ? { state: 'unknown', reason: 'unconfirmed' } : outcome);
  }

  /** P5 O7 M5a: an outcome's `result` as the executing side meant it: read back from the tagged form when the peer tags. */
  #read(outcome: unknown): unknown {
    if (!isObject(outcome) || !('result' in outcome) || this.#deps.peerCapabilities()?.includes(BYTES_CAPABILITY) !== true) return outcome;
    return { ...outcome, result: fromWire(outcome.result) };
  }

  #ack(entry: Entry, refusal: string | null): void {
    this.#clearTimers(entry);
    if (refusal === null) {
      entry.acked = true;
      this.#progress(entry, 'accepted');
      this.#after(entry, this.#deps.timing.DONE_QUERY_MS, () => this.#query(entry));
      return;
    }
    this.#left(entry);
    if (entry.ambiguous) return this.#query(entry);
    entry.outstanding = false;
    if (refusal === 'step-up' && entry.mode === 'if-asked' && !entry.signed) return void this.#sign(entry);
    this.#settle(entry, { state: 'refused', reason: refusal });
  }

  #done(entry: Entry, outcome: unknown): void {
    const terminal = terminalOf(outcome);
    if (terminal !== null && !(terminal.state === 'refused' && entry.ambiguous)) return this.#outcome(entry, terminal);
    if (isObject(outcome) && outcome.state === 'unknown' && outcome.reason === 'unwritten') return this.#settle(entry, { state: 'unknown', reason: 'unwritten' });
    // in-progress, unknown, or a refusal of an act that may have run: the ledger says.
    this.#clearTimers(entry);
    this.#left(entry);
    this.#query(entry);
  }

  #queried(entry: Entry, state: string, outcome: unknown, reason: string | undefined, ledger: string | null): void {
    if (!entry.querying) return; // an answer to a query of an earlier channel, or one already superseded
    entry.querying = false;
    switch (state) {
      case 'done': {
        const terminal = terminalOf(outcome);
        if (terminal !== null) return this.#outcome(entry, terminal);
        return this.#requery(entry);
      }
      case 'refused':
        if (outcome !== undefined) return this.#outcome(entry, terminalOf(outcome) ?? { state: 'refused', reason: isObject(outcome) && typeof outcome.reason === 'string' ? outcome.reason : 'refused' });
        // The endpoint's authorization could not be answered now (its inputs moved, the org or the ref briefly away):
        // asked again. Any other reason is the machine declining to say (`grade`, `class`): unknown for good.
        if (reason === 'unavailable') return this.#requery(entry);
        return this.#settle(entry, { state: 'unknown', reason: reason ?? 'refused' });
      case 'not-received':
        if (entry.ledger !== ledger) return this.#settle(entry, { state: 'unknown', reason: 'other-ledger' });
        return this.#follows(entry) ? this.#again(entry) : this.#settle(entry, { state: 'not-sent' });
      case 'expired':
        return this.#settle(entry, { state: 'unknown', reason: 'expired' });
      case 'in-progress':
        this.#left(entry);
        return this.#requery(entry);
      default: // unavailable
        return this.#requery(entry);
    }
  }

  /** RW6: whether an act its named ledger never got goes once more by itself (the module's header). */
  #follows(entry: Entry): boolean {
    if (entry.action?.action === 'artifacts.update' && 'spaceId' in entry.action.args) return false;
    return entry.ledger !== null && !entry.signed && !entry.oneChannel && !NEVER_FOLLOWS.has(entry.action.action) && this.#inWindow(entry) && this.#deps.now() < entry.followBy && this.#takes(entry, 'copy');
  }

  /** The new copy must leave within the grace, including any time recording it. */
  #again(entry: Entry): void {
    const opCreated = new Date(this.#deps.now()).toISOString();
    const before = entry.opId;
    this.#entries.delete(before);
    entry.opId = random(16);
    entry.opCreated = opCreated;
    entry.action = { ...entry.action, opId: entry.opId, opCreated, nonce: random(NONCE_BYTES) };
    entry.outstanding = entry.ambiguous = entry.acked = false;
    entry.queryAttempt = 0;
    entry.following = true;
    // atOnce still guards an unsent part, including this new one on this channel.
    if (TRANSFER_PARTS.has(entry.action.action)) entry.strayed = false;
    this.#entries.set(entry.opId, entry);
    if (entry.horizon !== null) clearTimeout(entry.horizon);
    this.#armHorizon(entry);
    this.#deps.log(`${entry.action.action} ${before} never came to the machine, by its ledger: sent as ${entry.opId}`);
    this.#trySend(entry);
  }

  /** Nothing of the act waits on the current channel any more. */
  #left(entry: Entry): void {
    if (!entry.here) return;
    entry.here = false;
    this.#deps.eased?.();
  }

  async #sign(entry: Entry): Promise<void> {
    const signedIn = this.#deps.signedIn();
    if (signedIn === null) return this.#settle(entry, { state: 'refused', reason: 'offline' });
    entry.signing = true;
    const a = entry.action;
    let result: Awaited<ReturnType<SignedIn['stepUp']['sign']>>;
    try {
      result = await signedIn.stepUp.sign({
        machine: a.machine,
        action: a.action,
        args: a.args,
        session: a.session,
        context: a.context,
        requestDigest: a.requestDigest,
        opId: a.opId,
        opCreated: a.opCreated,
      });
    } catch {
      result = { ok: false, reason: 'failed' };
    }
    entry.signing = false;
    if (entry.settled) return;
    if (!result.ok) return this.#settle(entry, { state: 'refused', reason: result.reason === 'malformed' ? 'malformed' : 'step-up-cancelled' });
    if (result.action.opId !== entry.opId || result.action.opCreated !== entry.opCreated) return this.#settle(entry, { state: 'refused', reason: 'malformed' });
    if (!fits(result.action)) return this.#settle(entry, { state: 'refused', reason: 'too-large' });
    entry.action = result.action;
    entry.signed = true;
    this.#signedAt(entry, this.#deps.now(), result.confirmedAt);
    this.#trySend(entry);
  }

  /** Its machine takes it for so long from its signature, and the person's own time runs from their confirmation. */
  #signedAt(entry: Entry, at: number, confirmedAt: number | undefined): void {
    entry.windowFrom = at;
    if (entry.backBy < Infinity && confirmedAt !== undefined) entry.backBy = confirmedAt + GRACE_MS;
  }

  /** An act with no copy out: sent now if a channel is current, else held for the rest of its window. */
  #trySend(entry: Entry): void {
    if (!this.#inWindow(entry) || entry.strayed) return this.#settle(entry, { state: 'refused', reason: 'offline' });
    if (this.#deps.current()) this.#clearTimers(entry); // the one that waited for a channel
    if (entry.writing) return; // it goes on from there
    if (this.#deps.current()) {
      if (entry.open?.() === false) return this.#settle(entry, { state: 'refused', reason: 'withdrawn' });
      return entry.leaving === null || entry.written?.opId === entry.opId ? this.#transmit(entry) : void this.#leave(entry);
    }
    this.#progress(entry, 'waiting');
    this.#armWindow(entry);
  }

  /** RW6: what is written before a copy goes, then the act on its way again: the channel, its window and a Cancel may have changed meanwhile. */
  async #leave(entry: Entry): Promise<void> {
    if (!this.#offered(entry, 'copy')) return;
    const op = this.#leavingOp(entry, this.#ledgers.get(entry.executor) ?? null);
    entry.writing = true;
    let written = true;
    try {
      await entry.leaving!(op);
    } catch (error) {
      written = false;
      this.#deps.log(`${entry.action.action} ${op.opId} could not be recorded, so it is not sent: ${error instanceof Error ? error.message : String(error)}`);
    }
    entry.writing = false;
    if (entry.settled) return;
    if (!written) return this.#settle(entry, { state: 'refused', reason: 'unrecorded' });
    entry.written = { opId: op.opId, ledger: op.ledger };
    this.#trySend(entry);
  }

  #leavingOp(entry: Entry, ledger: string | null): LeavingOp {
    return { opId: entry.opId, opCreated: entry.opCreated, executor: entry.executor, ledger };
  }

  /** The ledger an act went under, told where it isn't the one written with it. */
  #note(entry: Entry): void {
    if (entry.noted === null || entry.written === null || entry.written.ledger === entry.ledger) return;
    entry.written.ledger = entry.ledger;
    entry.noted(this.#leavingOp(entry, entry.ledger));
  }

  #armWindow(entry: Entry): void {
    this.#clearTimers(entry);
    const left = this.#windowEnd(entry) - this.#deps.now();
    this.#after(entry, Math.max(0, left), () => {
      if (!entry.outstanding && !entry.signing) this.#settle(entry, { state: 'refused', reason: 'offline' });
    });
  }

  #inWindow(entry: Entry): boolean {
    return this.#deps.now() < this.#windowEnd(entry);
  }

  /** Whether the machine was never away past `backBy`, now included: a link that only changes its route isn't. */
  stood(backBy: number): boolean {
    return this.#deps.current() ? this.#backAt <= backBy : this.#deps.now() < this.#awayBy(backBy);
  }

  #awayBy(backBy: number): number {
    return Math.max(backBy, (this.#lostAt ?? -Infinity) + SWAP_MS);
  }

  #windowEnd(entry: Entry): number {
    const back = this.#deps.current() ? (this.stood(entry.backBy) ? Infinity : -Infinity) : this.#awayBy(entry.backBy);
    return Math.min(back, entry.windowFrom + this.#deps.timing.ACT_FRESH_MS, entry.sendBy ?? Infinity, entry.following ? entry.followBy : Infinity);
  }

  /** Whether the current channel's peer reads `entry`'s executor and lists what a copy of it, or a query of it, needs. */
  #takes(entry: Entry, kind: 'copy' | 'query'): boolean {
    const capabilities = this.#deps.peerCapabilities();
    if (capabilities === null) return true;
    const needs = kind === 'copy' ? entry.needs : entry.needs.filter((needed) => !entry.copyOnly.includes(needed));
    return peerTakesExecutor(entry.executor, capabilities) && needs.every((needed) => capabilities.includes(needed));
  }

  /** `#takes`, else the act settles (see the header). */
  #offered(entry: Entry, kind: 'copy' | 'query'): boolean {
    if (this.#takes(entry, kind)) return true;
    this.#settle(entry, entry.outstanding ? { state: 'unknown', reason: 'not-offered' } : { state: 'refused', reason: 'not-offered' });
    return false;
  }

  /** The one copy, on the current channel: the act as built or signed, its `created` now unless signed. */
  #transmit(entry: Entry): void {
    this.#clearTimers(entry);
    if (!this.#offered(entry, 'copy')) return;
    if (!entry.signed) entry.action = { ...entry.action, created: new Date(this.#deps.now()).toISOString() };
    if (!this.#send({ t: 'act', action: entry.action }, entry)) {
      if (!entry.outstanding) this.#armWindow(entry);
      return;
    }
    entry.outstanding = true;
    entry.here = true;
    entry.acked = false;
    entry.ledger = this.#ledgers.get(entry.executor) ?? null;
    this.#note(entry);
    this.#progress(entry, 'sent');
    // RW7: its answer has its time from when it went; nothing can answer one that still waits its turn
    const awaitAck = () => {
      if (this.#deps.waits?.(sendAs(entry).flow) === true) return this.#after(entry, WAITS_POLL_MS, awaitAck);
      this.#after(entry, this.#deps.timing.ACK_TIMEOUT_MS, () => {
        entry.ambiguous = true;
        this.#query(entry);
      });
    };
    awaitAck();
  }

  /** Asks the executor's ledger, now if a channel is current, else at the next one. */
  #query(entry: Entry): void {
    this.#clearTimers(entry);
    this.#progress(entry, 'unknown');
    if (this.#deps.now() - Date.parse(entry.opCreated) > OP_HORIZON_S * 1000) return this.#settle(entry, { state: 'unknown', reason: 'expired' });
    if (!this.#deps.current() || !this.#offered(entry, 'query')) return;
    if (this.#send({ t: 'query', opId: entry.opId, opCreated: entry.opCreated, executor: entry.executor }, entry)) entry.querying = true;
  }

  #requery(entry: Entry): void {
    const delays = this.#deps.timing.QUERY_BACKOFF_MS;
    const delay = delays[Math.min(entry.queryAttempt, delays.length - 1)];
    entry.queryAttempt += 1;
    this.#after(entry, delay, () => this.#query(entry));
  }

  #after(entry: Entry, ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      entry.timers.delete(timer);
      if (!entry.settled) run();
    }, ms);
    entry.timers.add(timer);
  }

  #clearTimers(entry: Entry): void {
    for (const timer of entry.timers) clearTimeout(timer);
    entry.timers.clear();
  }

  #progress(entry: Entry, progress: ActProgress): void {
    if (entry.progress === progress) return;
    entry.progress = progress;
    for (const listener of [...entry.listeners]) listener(progress);
  }

  #settle(entry: Entry, outcome: ActOutcome): void {
    if (entry.settled) return;
    entry.settled = true;
    this.#clearTimers(entry);
    if (entry.horizon !== null) clearTimeout(entry.horizon);
    this.#entries.delete(entry.opId);
    if (outcome.state === 'unknown' && entry.ledger !== null) this.#noted.set(entry.opId, entry.ledger);
    else this.#noted.delete(entry.opId);
    this.#deps.eased?.();
    entry.resolve(outcome);
  }
}
