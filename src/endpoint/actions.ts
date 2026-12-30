// Actions to their executing side (O10 M7; RL4, RL §4.7; Interfaces §B, §H). An `act` is checked at the endpoint, then
// handed to the side that runs it, which keeps the one durable ledger for its `opId`, bound to the operation and its
// sender; the endpoint keeps none for others' actions (only freshness.ts's nonce window).
//
// The endpoint's checks, in order, the first refusal answering `ack {state: 'refused', reason}`:
//   1. freshness and replay (freshness.ts: `stale`, `malformed`, `expired`, `replayed`), before anything is read;
//   2. authorization (M5's gate, which calls `execute` with what it decided). The action's fingerprint is taken before
//      it is decided (P5 O7 M5a fix wave 1), so `execute` hands a lane B, machine, pty host or artifact act to its ledger
//      with nothing awaited from its decision's continuation, and each asks the decision whether it stands (`stands`)
//      in the step it is accepted and sent, decided again once when it moved: a right withdrawn after that step finds
//      the act on its way, never run on a decision that no longer stood;
//   3. the lane's shape and context: a lane B action carries a lane B context, the engine session it was authorized
//      against is the one the session runs now (`unavailable`: the machine's index lags it, P5 O7 M2), and its
//      `launchId` and `engineSessionId` are the session's now (`context`; the engine host rechecks both at its claim);
//      a lane A action's launch is its member's bridge now (`context`), a member with no bridge has nothing to fence it
//      (`unavailable`), its own fields must agree with its args (`malformed`) (rl10's `rpc`);
//   4. an executor that keeps a ledger: the engine host (lane B, `host.op`), sminos (lane A, RL10's `rpc`), the endpoint
//      itself (endpoint-actions.ts) or the machine's services (P5 O3-D M4: `machine.op`, `mawsd`'s spine, whose ledger
//      claims no launch, so a session's context is not read for it), or the pty host (P5 O7 M3: `pty.op`, the shape of
//      `machine.op`, with no sealed action: no reader of a terminal's act needs its proof, and the pty host keeps none);
//      main's commands are `no-ledger` until main gives them one.
// Then `ack {state: 'accepted'}`, and `done {opId, outcome}` when the executing side answers, its own refusals
// (`tombstoned`, `op-conflict`, `digest-mismatch`, `context`, `expired`, `unavailable`) included. An outcome is in
// sminos's vocabulary on either lane, so a device reads one: lane A's is sminos's `rpc-result` outcome; lane B's and the
// endpoint's are the ledger's answer read so (`outcomeOf`: a command that answered `{state: 'done', result}`, one that
// failed `{state: 'failed', error}`; `{state: 'refused', reason}`; `{state: 'in-progress'}`). An engine host that can't
// be reached once the action is handed on leaves it unknown (`{state: 'unknown', reason}`): the device asks by `query`.
//
// What reaches the engine host or the machine's services carries the asking channel's `ClientRef` (P5 O7 M2).
//
// P5 O7 M8: a `session.send`'s `uploads` are read into its content after the context check and before the ledger
// (send-uploads.ts), so what the engine host claims and queues is the send with its documents. The claim's fingerprint is
// the sealed action's, which names the uploads: a resealed copy reads them again and the ledger answers it as the first
// (an upload swept between the two, a day after its root's last upload, would refuse the copy `malformed` instead).
//
// P5 O7 M4: a `machine` act goes to `machine.op` with the sealed action beside its claim (`action`), which the services'
// ledger keeps and hands to the handler as the requester's proof (`session.spawn`'s `launchedBy`, RL9's `ownersProof`).
// `files.upload` goes without it: its args are the file's bytes, which the ledger would keep for a day, and the claim's
// fingerprint binds the op to its action already. The services are this build's own, in `mawsd`'s process, so every
// field this build sends (`action`, an upload's `part`, `session.spawn`) is one they read.
//
// Lane A's copies go through lane-a.ts, which asks sminos whose an op is before a first copy goes down and routes each
// result by the nonce it answers, and (UX wave U1a, UC-1) tells this machine's spine `laneA.accepted` when an answer's
// result is `done`.
//
// P5 O7 M5a (M5 "Artifact writes are engine-host acts with no session"): an artifact's write (an engine-host row whose
// target rule is `artifact`) names no session and is sealed with no context, so it goes to the engine host's ledger as
// `host.artifactOp` (ARTIFACT_OP): the claim's fields and `target`, the artifact authorization placed (`artifact:<id>`,
// `artifact:` for the orphan form), which the ledger keeps and `host.opQuery` answers, so a query re-places the artifact
// (queries.ts); no status is read, the rule having placed the target. Its `input` is the action's `args` as sealed, in the
// bytes codec's tagged form for a device that carries bytes (the ledger decodes its own copy). An engine host that
// predates the command answers `unknown_command` (its runtime: a name outside its registry): nothing ran, and the act is
// `refused {reason: 'unavailable'}`, logged, until the host is replaced. Every `done` result goes to a device that listed
// `rl2.bytes` tagged (bytes.ts). An artifact act's result tells its sender nothing of a session they don't view
// (session-safe.ts, P5 O7 M5a2 fix wave 1).
//
// P5 O7 M5c: a `machine` act on the `artifact` rule (a lease's `connectors.call` and `refresh`, Send to's `delivery.send`
// and `cancel`) is claimed with the artifact authorization placed (the claim's `target`, `artifact:<id>`), so a query
// re-places it as an artifact write's is; a `delivery.send` handed on is kept with its artifact for its cancel (leases.ts);
// and its result tells the sender nothing of a session (session-safe.ts: a call's `via.sessionId`).
//
// P5 O7 M5c review 1: a `delivery.send` is pending on its channel from the step it is received (leases.ts), so a cancel
// the device sends while the send is decided is placed on it. Such a cancel, once decided, waits on its send and is
// handed on in the step the send is admitted, before the send; a send refused, its waiting cancel is refused
// `no-target`. A cancel goes to the machine only for a run its channel holds reserved. Every refusal of a received act
// (the gate's, through `refused`, and this module's own) settles its pending send.
//
// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P5; N8, N9, N22): every
// `machine.op` claims the asking channel's device class (`clientClass`, which the handler reads and the ledger does not
// keep; no `pty.op` does: its claim is a closed shape). A sheet act (a `machine` row on the `sheet` rule) claims its
// session as `sheet`, the engine session the decision placed, which the ledger keeps as the target `sheet:<id>`. It is
// admitted only while the sender holds `converse` on the session in the step it is accepted and sent (the standing check,
// sheet-standing.ts: the binding, the kind and the rank read then; `moved` decides the act again, once). Its `done` is a
// publication of its own: the outcome goes to a sender who views the session as it is sent; one below `view` is told
// `{state: 'unknown', reason: 'grade'}`, which says nothing of the sheet, and nothing is sent to the machine again (the
// door ran once).
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q3, V2): a sheet act from the
// phone's class is admitted, refused past the floor and completed at ownership, and one who lost it hears `class`, not
// `grade`, as does one whose session's binding could not be read once the bindings were ready (V1) (sheet-standing.ts'
// `classFloor` and `refusedAs`, the one place that knows either).
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21, N28, §T7): a
// sheet act is judged on its record's keeper, and a put carries the keeper and generation it was judged on (`judged`,
// set here over whatever the device sent), which the door appends under only while they are the record's. A put the
// door refused for a keeper that moved (`moved`, read before `why`) is judged again on the newer of the keeper it names
// and the record's now, and sent once more with that pair, as an operation of its own (`movedOpId`: the ledger answers a
// known id with what it kept), never again with the old one and never a third time; a caller who does not stand on the
// keeper then hears what a caller who lost its standing hears. No caller is told `moved`: its outcome says `busy`.
// M4's fix round: the outcome told is judged on the latest keeper the door named (a second `moved` included), and names
// a successor only as `successorsAsSeen` lets it (fix round 2: `outcomeAsSeen`, no session the caller does not view, judged on
// the record as the disk holds it at the hand-over).
//
// Each action in flight holds `mawsd` (`hold('op')`) until its result is recorded: lane B's and the endpoint's until
// their answer, lane A's until sminos's result or its channel's close (sminos keeps its result, and a reconnecting device
// asks). `stop()` takes no action more (`restart`) and waits up to STOP_WAIT_MS for those in flight.
import { createHash } from 'node:crypto';
import type { RewindFilesOutcome } from '@shared/engine/rewind-outcome'; // RW10 G2
import type { AppSessionId } from '@shared/graph/ids';
import type { WaitedLook, WakePressed, WakeWaited } from '@shared/host/op-waited';
import { WAKES_FIRST, WAKING_SEND, type WakingWhy } from '@shared/sessions/waking'; // RW10 G2
import type { CommandInput, PtySpawnPlacedInput } from '@shared/ipc/schema';
import { FolderPlaceOutputSchema } from '@shared/ipc/schema/folder'; // RW9 F5
import { OLDER_TERMINALS } from '@shared/ipc/schema/pty'; // RW9 F5
import { WAITED_LOOK_MS, WAITS_MS, WAITS_SKEW_MS, plainWaitedText, type WaitedWhy } from '@shared/sessions/waited';
import { standingOf, type StandingContext } from './standing';
import { actionFingerprint, type ActMessage, type RefusalReason } from 'org-protocol';
import { DRAIN_REPLIES } from '@shared/host/host-supervisor'; // UX wave U9: a completion's act reads no status
import { isSpaceWrite } from '@shared/ipc/names/spaces';
import { ENGINE_COMPOSER_ACTS_CAPABILITY, ENGINE_WAITED_SENDS_CAPABILITY, ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY, ENGINE_TURN_BOUND_STOP_CAPABILITY } from '@shared/host/socket-protocol'; // RL2's bound answer and Stop
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { ArtifactTarget, PastFloor } from './authorize';
import { doneMessage } from './bytes';
import type { RemoteChannel } from './channels';
import type { MediaPart } from './media';
import type { EndpointActions } from './endpoint-actions';
import type { Freshness } from './freshness';
import type { Granted } from './gate';
import type { Leases } from './leases';
import { DECISION_MOVED, LaneA, type LaneAContext } from './lane-a';
import { OFFERS, type Offers } from './offers';
import type { RpcResult } from './rl10/link';
import { readSendUploads } from './send-uploads';
import { dispatchAs, type EndpointServices } from './services';
import { sendArtifactAnswer, SESSION_NAMING, type SessionSafe } from './session-safe';
import { outcomeAsSeen } from './sheet-handover';
import { classFloor, prepareSheetStanding, refusedAs, type SheetKept, type SheetStanding, type SheetStandingContext, type SheetVerdict } from './sheet-standing';
import { SheetUnavailable, verifiedSheet } from './targets';

export const STOP_WAIT_MS = 2000;
const NEVER_KEPT = 1000;
/** A row stays, under the same ids, after its launch ended (RW10 G2). */
const ENDED: ReadonlySet<unknown> = new Set(['exiting', 'exited']);

/**
 * `machine` acts whose sealed action the services' ledger does not keep: their args are bulk bytes (P5 O7 M4), or (P5 O8
 * M6a) a composer's draft, written at each pause in the typing, which no handler reads a proof from, or (UX wave U6f,
 * point 3; RW9 F3) a file's save, whose args hold the file's text; and (RW10 G10) a side thread's open, for its pictures.
 */
export const KEPT_WITHOUT_ACTION: ReadonlySet<string> = new Set(['sheet.uploadPart', 'files.upload', 'session.history.append', 'session.drafts.set', 'session.terminalDraft.set', 'files.writeOutside', 'files.write', 'folder.write', 'files.writePart', 'files.writeOutsidePart', 'folder.writePart', 'side.thread.open']);
/** The setup acts that read in their checked directory, and so take the asking member's opens with it. */
const OPENED_ACTS: ReadonlySet<string> = new Set(['session.addDirectory', 'session.projects.addFolder', 'session.projects.relocate']);

/**
 * P5 O7 M5a: the engine host's ledger command for an act with no session (an artifact's write), and the answer of a host
 * that predates it, which the act reads as `refused unavailable`.
 */
export const ARTIFACT_OP = { name: 'host.artifactOp', predates: 'unknown_command' } as const;

export type ActionsContext = {
  standings?(): StandingContext;
  wakeWaited?: WakeWaited;
  wakePressed?: WakePressed; // RW10 G2
  freshness: Freshness;
  own: EndpointActions;
  rl10: LaneAContext['rl10'];
  dispatch: EndpointServices['dispatch'];
  hold(reason: string): () => void;
  /** Each answer of the engine host's to an act, for what it says of its ledger (`closedLedgerOf`, `ledgerAnswered`). */
  engineHostLedger?(answer: unknown): void;
  offers?: Offers;
  now(): number;
  log(line: string): void;
  /** P5 O7 M5a2 fix wave 1: what an artifact act's result says of sessions (session-safe.ts). */
  sessionSafe?: SessionSafe;
  /** P5 O7 M5c: the runs each channel sent, for their cancel (leases.ts); review 1: the sends still being decided. */
  leases?: Pick<Leases, 'reserveRun' | 'sendEnded' | 'pendRun' | 'holdCancel' | 'sendRefused' | 'reserved'>;
  /** The question sheet's C6.1: what a sheet act's standing check reads (sheet-standing.ts), beside the act's dispatch. */
  ranks: SheetStandingContext['ranks'];
  bindings: SheetStandingContext['bindings'];
  records: SheetStandingContext['records'];
  /** RL2's bound Stop and answer: whether the engine host's welcome lists `capability` now (EndpointServices.engineHostLists); absent: none. */
  engineHostLists?(capability: string): boolean;
};

/** The question sheet's C6.1 (N8): the prefix of the target the services' ledger stores for a sheet act, which a query reads back. */
export const SHEET_TARGET = 'sheet:';

/** A ledger's kept result (`{ok: true, value}` or `{ok: false, error}`) as a device reads an outcome. */
export function outcomeOf(result: unknown): unknown {
  if (!isObject(result)) return { state: 'failed', error: { code: 'internal' } };
  return result.ok === true ? { state: 'done', result: result.value } : { state: 'failed', error: result.error };
}

/** A ledger's answer to an action (host.op's, the endpoint's own) as `done`'s outcome; why a ledger is closed is the
 * machine's status, not the device's. */
function answered(answer: unknown): unknown {
  if (!isObject(answer)) return answer;
  // RW6: it ran, and its ledger could not write down what came of it: nobody will be able to say, so it is not `done` (an
  // engine host from before RW6 says `done` beside its closed ledger)
  if ((answer.state === 'done' || answer.state === 'in-progress') && closedLedgerOf(answer) !== null) return { state: 'unknown', reason: 'unwritten' };
  if (answer.state === 'done') return outcomeOf(answer.result);
  const outcome = { ...answer };
  delete outcome.ledger;
  return outcome;
}

/** RW9 F5: `pty.spawnIn` as the pty host takes it: the folder in the binding's place. */
const placedInput = ({ chat, label, cols, rows }: CommandInput<'pty.spawnIn'>, folder: PtySpawnPlacedInput['folder']): PtySpawnPlacedInput => ({ chat, label, cols, rows, folder });

/** Whether a pty host answered an act as one that doesn't know it: no ledger at all, or a ledger, open, that has no such act. */
const predatesAct = (answer: HostResponse): boolean =>
  answer.ok ? isObject(answer.value) && answer.value.state === 'refused' && answer.value.reason === 'unavailable' && closedLedgerOf(answer.value) === null : answer.error.code === 'unknown_command';

/** Why the engine host's ledger is closed, as its answer says it (`ledger`, on every answer while it is), or null: open. */
export function closedLedgerOf(value: unknown): string | null {
  return isObject(value) && typeof value.ledger === 'string' ? value.ledger : null;
}

/** Whether the engine host's ledger was asked for this answer: not for an act the host refuses by its name or its input (src/engine-host/ops.ts, `admit`). */
export function ledgerAnswered(value: unknown): boolean {
  return isObject(value) && typeof value.state === 'string' && !(value.state === 'refused' && (value.reason === 'unavailable' || value.reason === 'malformed'));
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** C8 (N28): the keeper and generation a put's outcome says the record moved to (the door's exit 6), or null. */
export function movedOf(outcome: unknown): SheetKept | null {
  if (!isObject(outcome) || outcome.state !== 'done' || !isObject(outcome.result)) return null;
  const { ok, why, moved } = outcome.result;
  if (ok !== false || why !== 'busy' || !isObject(moved)) return null;
  const { keeper, keeperGen } = moved;
  return typeof keeper === 'string' && keeper !== '' && typeof keeperGen === 'number' && Number.isSafeInteger(keeperGen) && keeperGen >= 0 ? { keeper, keeperGen } : null;
}

/** C8 (N28): an outcome as a device is told it: a put's `moved` taken off, so it says `busy`, a word every caller knows. */
export function withoutMoved(outcome: unknown): unknown {
  if (!isObject(outcome) || !isObject(outcome.result) || !('moved' in outcome.result)) return outcome;
  const { moved: _moved, ...result } = outcome.result;
  void _moved;
  return { ...outcome, result };
}

/** C8 (N28): the operation id a put sent again after `moved` goes under, one per operation (the ledger's id form). */
export const movedOpId = (opId: string): string => createHash('sha256').update(`sheet-moved:${opId}`).digest('base64url').slice(0, 43);

/** A send and its sign-in share the channel's reservation, so delivery.cancel can stop either by id. */
const runIdOf = (args: unknown): string | null => (isObject(args) && typeof args.runId === 'string' ? args.runId : null);

const startedRun = ({ action, args }: ActMessage['action']) => action === 'delivery.send' || action === 'delivery.connect' ? runIdOf(args) : null;

/** P5 O7 M5a: the prefix of the target a claim stores for an artifact act, which a query reads back (queries.ts). */
export const ARTIFACT_TARGET = 'artifact:';
/** The target an artifact act's claim stores: `artifact:<id>`, `artifact:` for the orphan form. */
const artifactTarget = ({ artifactId }: ArtifactTarget): string => `${ARTIFACT_TARGET}${artifactId ?? ''}`;

export class Actions {
  readonly #inflight = new Set<Promise<unknown>>();
  /** Lane A's copies, and whose an op is (lane-a.ts). */
  readonly #laneA: LaneA;
  /** Every hold out for an action in flight; `stop` lets go of those still out once it has waited. */
  readonly #holds = new Set<() => void>();
  #stopping = false;
  /** Each received action's fingerprint, taken before its decision (`receive`), read by `execute`. */
  readonly #fingerprints = new WeakMap<ActMessage, string>();
  /** Each received action's way back to authorization, taken once (a lane B act whose decision moved under its status read). */
  readonly #decideAgain = new WeakMap<ActMessage, () => void>();
  /** P5 O7 M5c review 1: each received `delivery.send` still pending (leases.ts' `pendRun`), until it is admitted or refused. */
  readonly #pending = new WeakSet<ActMessage>();
  /**
   * C8 (the branch review): the puts whose act is still running, by `<member>\n<opId>`: from before the first send until
   * the act ends, so a `moved` the ledger already holds may still be sent again (`retrying`). Counted per key: a reseal
   * shares its original's member and op id, and the original may still be running when the reseal ends.
   */
  readonly #running = new Map<string, number>();
  // From receipt, before even the fingerprint, until the engine host has answered. A reseal never wakes twice.
  readonly #waking = new Map<string, ActMessage>();

  /** RW10 G2: the ids a device was told never came: a copy of one that comes after all starts nothing. The ledger's own tombstone would refuse it only after the wake. */
  readonly #never = new Set<string>();

  neverCame(member: string, opId: string): void {
    this.#never.add(`${member}\n${opId}`);
    if (this.#never.size > NEVER_KEPT) this.#never.delete(this.#never.values().next().value!);
  }

  waking(member: string, opId: string): boolean {
    return this.#waking.has(`${member}\n${opId}`);
  }

  #finishWake(channel: RemoteChannel, m: ActMessage): void {
    const key = `${channel.member}\n${m.action.opId}`;
    if (this.#waking.get(key) === m) this.#waking.delete(key);
  }

  /**
   * C8 (the branch review): whether `member`'s put `opId` is still running here, so a second send after a `moved` may
   * still come (a query tells it in flight, not the first refusal as final).
   */
  retrying(member: string, opId: string): boolean {
    return (this.#running.get(`${member}\n${opId}`) ?? 0) > 0;
  }

  constructor(private readonly ctx: ActionsContext) {
    this.#laneA = new LaneA({
      rl10: ctx.rl10,
      ranks: ctx.ranks,
      media: ctx.own.media,
      hold: (reason) => ctx.hold(reason),
      now: () => ctx.now(),
      // UX wave U1a (UC-1, Interfaces §B): this machine's lane A list hides an answer sminos took, before its settlement
      accepted: async (session, request, at) => {
        const told = await ctx.dispatch('machine', 'laneA.accepted', { session, request, ...(at !== undefined && { at }) });
        if (!told.ok) throw new Error(`${told.error.code}: ${told.error.message}`);
      },
      log: (line) => ctx.log(line),
    });
  }

  /** The channel's `act` route: freshness and replay, then `authorized` (the gate, which calls `execute`). */
  receive(channel: RemoteChannel, m: ActMessage, authorized: (channel: RemoteChannel, m: ActMessage) => void): void {
    const refusal = this.#stopping ? 'restart' : this.ctx.freshness.check(m.action, channel.device, this.ctx.now());
    if (refusal !== null) return void channel.send({ t: 'ack', opId: m.action.opId, state: 'refused', reason: refusal });
    // P5 O7 M5c review 1: a send is pending from here, so its channel's cancel is placed on it while it is decided; one
    // past the channel's bound, or a second of an id pending, is `busy` at once
    const runId = startedRun(m.action);
    const artifactId = runId !== null && isObject(m.action.args) && typeof m.action.args.artifactId === 'string' ? m.action.args.artifactId : null;
    if (this.ctx.leases !== undefined && runId !== null && artifactId !== null) {
      if (!this.ctx.leases.pendRun(channel, runId, artifactId, m.action.action === 'delivery.connect')) return void channel.send({ t: 'ack', opId: m.action.opId, state: 'refused', reason: 'busy' });
      this.#pending.add(m);
    }
    if (WAKES_FIRST.has(m.action.action)) {
      const key = `${channel.member}\n${m.action.opId}`;
      if (this.#never.has(key)) return this.refused(channel, m, 'tombstoned');
      if (this.#waking.has(key)) {
        channel.send({ t: 'ack', opId: m.action.opId, state: 'accepted' });
        channel.send(doneMessage(channel, m.action.opId, { state: 'in-progress' }));
        return;
      }
      if (m.action.action === 'session.send.waited' && !this.ctx.standings?.().linked()) return this.refused(channel, m, 'unavailable');
      this.#waking.set(key, m);
    }
    const fingerprinted = actionFingerprint(m.action).then(
      (fingerprint) => {
        if (channel.closed) return this.#finishWake(channel, m);
        if (this.#stopping) return this.refused(channel, m, 'restart');
        this.#fingerprints.set(m, fingerprint);
        this.#decideAgain.set(m, () => authorized(channel, m));
        authorized(channel, m);
      },
      (error: unknown) => {
        this.ctx.log(`endpoint: an action on channel ${channel.key} could not be fingerprinted: ${(error as Error).message}`);
        this.#finishWake(channel, m);
        if (!channel.closed) this.refused(channel, m, 'unavailable');
      },
    );
    this.#track(fingerprinted);
  }

  /**
   * A received action refused (the gate's `actRefused` executor, and this module's own refusals): answered, and a send
   * still pending settled, its waiting cancel refused with it (P5 O7 M5c review 1).
   */
  refused(channel: RemoteChannel, m: ActMessage, reason: string): void {
    this.#finishWake(channel, m);
    if (m.action.action === 'session.send.waited' && reason === 'grade' && !this.ctx.standings?.().linked()) reason = 'unavailable';
    channel.send({ t: 'ack', opId: m.action.opId, state: 'refused', reason });
    if (this.#pending.delete(m)) this.ctx.leases?.sendRefused(channel, runIdOf(m.action.args)!);
  }

  /**
   * The question sheet's C6.1: a sheet act refused past the floor (`read-only`, and any later refusal), sent only while
   * the sender still stands where the decision placed them: its standing check judged at the rank it had passed, in the
   * step the refusal is sent. One who does not stand there now (the binding moved since the decision, or the shares) is
   * refused `grade`, as one below the floor is, so a stale binding and no binding read alike; bindings that cannot be read
   * are `unavailable`. `moved` prepares the check again, once.
   */
  refusedPastFloor(channel: RemoteChannel, m: ActMessage, reason: string, pastFloor: PastFloor): void {
    const dispatch = dispatchAs(this.ctx.dispatch, channel.client);
    // C6.3: a phone's refusal judged again at ownership, as its decision judged it
    const floor = pastFloor.own === true ? classFloor(channel.clientClass, pastFloor.grade) : pastFloor.grade;
    const told = (standing: SheetStanding): string | null => {
      const verdict = standing(pastFloor.session, floor);
      return verdict.is === 'moved' ? null : verdict.is === 'holds' ? reason : refusedAs(channel.clientClass, verdict);
    };
    const send = (why: string) => void (channel.closed || this.refused(channel, m, why));
    const run = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        let standing: SheetStanding;
        try {
          standing = await this.#sheetStanding(channel.member, dispatch);
        } catch (error) {
          this.ctx.log(`endpoint: a sheet act's refusal on channel ${channel.key} judged unavailable: ${(error as Error).message}`);
          return send('unavailable');
        }
        const why = told(standing);
        if (why !== null) return send(why);
      }
      send('unavailable');
    })();
    this.#track(run);
  }

  /** An authorized action, handed to its executing side (the gate's `act` executor). */
  execute(channel: RemoteChannel, m: ActMessage, decision: Granted): void {
    const progress = { accepted: false };
    const run = this.#execute(channel, m, decision, progress).catch((error: unknown) => {
      this.ctx.log(`endpoint: an action on channel ${channel.key} failed on its way to its executor: ${(error as Error).message}`);
      // Handed on already, its fate is the executor's to say: the device asks by `query`.
      if (progress.accepted) channel.send({ t: 'done', opId: m.action.opId, outcome: { state: 'unknown', reason: 'internal' } });
      else this.refused(channel, m, 'unavailable');
    });
    this.#track(run);
  }

  /** A copy of a send that was claimed already gets that one's result, whatever became of the session since; null: none was. */
  async #saidBefore(channel: RemoteChannel, { opId, opCreated }: ActMessage['action'], fingerprint: string, dispatch: EndpointServices['dispatch']): Promise<unknown> {
    const known = await dispatch('engine-host', 'host.opQuery', { opId, opCreated, tombstoneIfAbsent: false });
    if (!known.ok || !isObject(known.value)) return { state: 'refused', reason: 'unavailable' };
    const entry = known.value;
    if (entry.state === 'expired') return { state: 'unknown', reason: 'expired' };
    if (entry.state === 'done' || entry.state === 'in-progress') {
      if (entry.member !== channel.member || entry.fingerprint !== fingerprint) return { state: 'refused', reason: 'op-conflict' };
      return entry.state === 'done' ? outcomeOf(entry.outcome) : { state: 'in-progress' };
    }
    if (entry.tombstoned === true) return { state: 'refused', reason: 'tombstoned' }; // it was said that it never came (RW10 G2)
    return entry.state === 'not-received' ? null : { state: 'refused', reason: 'unavailable' };
  }

  /**
   * RW10 G2: a person's Send that starts the session (src/shared/sessions/waking.ts): the wake, then the words as the
   * engine host's own `session.send`, claimed under this operation's id. Until that claim nothing of the words is kept
   * here, so an end in between leaves an id that never came. A right taken away while it starts keeps the words back.
   */
  async #pressed(channel: RemoteChannel, { action }: ActMessage, decision: Granted, fingerprint: string, dispatch: EndpointServices['dispatch']): Promise<unknown> {
    const { appSessionId, conversation, content, uploads, resume, steer } = action.args as CommandInput<'session.send.waking'>;
    const { opId, opCreated } = action;
    const undelivered = (why: WakingWhy) => ({ state: 'done', result: { step: 'undelivered', why } });
    const target = decision.target;
    if (target?.lane !== 'B' || target.appSessionId !== appSessionId) return { state: 'refused', reason: 'unavailable' };
    const said = await this.#saidBefore(channel, action, fingerprint, dispatch);
    if (said !== null) return said;
    if (target.session !== conversation) return undelivered('moved');
    if (this.ctx.wakePressed === undefined) return undelivered('busy');
    // what can be wrong with the message is found before anything starts for it
    const read = await readSendUploads({ appSessionId, content, ...(uploads !== undefined && { uploads }) }, appSessionId, dispatch);
    if (!read.ok) return { state: 'refused', reason: read.reason };
    if (this.#stopping || decision.stands?.() === false) return undelivered('busy');
    const kept = await this.ctx.wakePressed(appSessionId as AppSessionId, conversation, resume === true);
    if (kept !== null) return { state: 'done', result: kept };
    const status = await dispatch('engine-host', 'session.status', { appSessionId });
    if (!status.ok || !isObject(status.value) || status.value.process !== 'ready' || typeof status.value.launchId !== 'string') return undelivered('busy');
    const { launchId, engineSessionId } = status.value;
    if (engineSessionId !== conversation) return undelivered('moved');
    if (this.#stopping || decision.stands?.() === false) return undelivered('busy');
    const answer = await dispatch('engine-host', 'host.op', {
      opId, opCreated, member: channel.member, device: channel.device, fingerprint, name: steer ? 'session.steer' : 'session.send', context: { launchId, engineSessionId }, input: steer === undefined ? read.args : { ...(read.args as object), priority: steer },
    });
    if (!answer.ok) return { state: 'unknown', reason: answer.error.code };
    this.ctx.engineHostLedger?.(closedLedgerOf(answer.value));
    return answered(answer.value);
  }

  // The device named a point, not a launch: only after the wake do we have the context the host will claim.
  async #waited(channel: RemoteChannel, { action }: ActMessage, decision: Granted, fingerprint: string, dispatch: EndpointServices['dispatch']): Promise<unknown> {
    const input = action.args as CommandInput<'session.send.waited'>;
    const { appSessionId, text, point, standing, until } = input;
    const { opId, opCreated } = action;
    const notSent = (why: WaitedWhy) => ({ state: 'done', result: { outcome: 'not-sent', why } });
    const unavailable = { state: 'refused', reason: 'unavailable' };
    if (!plainWaitedText(text)) return { state: 'failed', error: { code: 'invalid_input', message: 'Only a plain text message can wait.' } };
    const target = decision.target;
    const ctx = this.ctx.standings?.();
    if (!ctx || target?.lane !== 'B' || target.appSessionId !== appSessionId) return unavailable;
    const look: WaitedLook = async () => {
      const record = this.ctx.records.record(target);
      const held = await standingOf(ctx, record, channel.member);
      return () => {
        if (channel.closed || this.#stopping || !ctx.linked() || held === null || !decision.stands?.()) return 'again';
        if (record?.policyRev !== this.ctx.records.record(target)?.policyRev) return 'again';
        if (!held.yours || held.mark !== standing) return 'standing';
        const now = this.ctx.now();
        return until <= now || until > now + WAITS_MS + WAITS_SKEW_MS ? 'late' : null;
      };
    };
    const said = await this.#saidBefore(channel, action, fingerprint, dispatch);
    if (said !== null) return said;
    if (!this.ctx.engineHostLists?.(ENGINE_WAITED_SENDS_CAPABILITY)) return unavailable;
    const initial = (await look())();
    if (initial) return notSent(initial);
    let status = await dispatch('engine-host', 'session.status', { appSessionId });
    if (!status.ok && !status.error.message.startsWith('unknown session ')) return notSent('again');
    // The host can be ready while the service still owes a rewind repair or a first message.
    if (status.ok && (!isObject(status.value) || (status.value.process !== 'exited' && status.value.process !== 'ready'))) return notSent('again');
    if (!this.ctx.wakeWaited) return unavailable;
    const ready = status.ok && isObject(status.value) && status.value.process === 'ready';
    const why = await this.ctx.wakeWaited(appSessionId as AppSessionId, target.session, ready ? 'ready' : { point, until }, look);
    if (why) return notSent(why);
    if (!ready) status = await dispatch('engine-host', 'session.status', { appSessionId });
    if (!status.ok || !isObject(status.value) || status.value.process !== 'ready') return notSent('again');
    const { launchId, engineSessionId } = status.value;
    if (engineSessionId !== target.session || typeof launchId !== 'string') return notSent('moved');
    const record = await dispatch('machine', 'session.get', { appSessionId });
    if (!record.ok || !isObject(record.value)) return unavailable;
    if (record.value.archived === true || record.value.engineSessionId !== engineSessionId) return notSent('moved');
    const last = (await look())();
    if (last) return notSent(last);
    if (!this.ctx.engineHostLists?.(ENGINE_WAITED_SENDS_CAPABILITY)) return unavailable;
    const answer = await dispatch('engine-host', 'host.op', {
      opId, opCreated, member: channel.member, device: channel.device, fingerprint, name: action.action,
      context: { launchId, engineSessionId }, input: { ...input, by: this.ctx.now() + WAITED_LOOK_MS },
    });
    if (!answer.ok) return { state: 'unknown', reason: answer.error.code };
    this.ctx.engineHostLedger?.(answer.value);
    return answered(answer.value);
  }

  /** RW9 F5: the folder of an act's binding, or why it isn't to be had; null while the services can't be asked. */
  async #placed(args: unknown, { folder: by }: Granted, dispatch: EndpointServices['dispatch']): Promise<PtySpawnPlacedInput['folder'] | null> {
    if (by === undefined || !isObject(args)) return null;
    const answer = await dispatch('machine', 'folder.place', { binding: args.binding, by });
    const found = answer.ok ? FolderPlaceOutputSchema.safeParse(answer.value) : null;
    if (found?.success !== true) return null;
    return found.data.status === 'placed' ? { path: found.data.path, anchor: found.data.anchor } : { refused: found.data.reason };
  }

  wake(frame: Record<string, unknown>): Promise<() => boolean> {
    return this.#laneA.wake(frame);
  }

  /** sminos's result of a lane A action (lane-a.ts). */
  result(result: RpcResult): void {
    this.#laneA.result(result);
  }

  /** Takes no action more and waits, up to STOP_WAIT_MS, for those in flight to record their results. */
  async stop(): Promise<void> {
    this.#stopping = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.allSettled([...this.#inflight]), new Promise<void>((resolve) => (timer = setTimeout(resolve, STOP_WAIT_MS)))]);
    clearTimeout(timer);
    this.#laneA.stop();
    for (const release of [...this.#holds]) release();
  }

  /** `mawsd` held for one action, once: the returned function lets go. */
  #hold(): () => void {
    const release = this.ctx.hold('op');
    const once = () => {
      if (this.#holds.delete(once)) release();
    };
    this.#holds.add(once);
    return once;
  }

  async #execute(channel: RemoteChannel, m: ActMessage, decision: Granted, progress: { accepted: boolean }): Promise<void> {
    const { action } = m;
    const refuse = (reason: RefusalReason) => this.refused(channel, m, reason);
    const accept = () => {
      progress.accepted = true;
      channel.send({ t: 'ack', opId: action.opId, state: 'accepted' });
    };
    const offers = this.ctx.offers ?? OFFERS;
    const row = Object.hasOwn(offers.commands, action.action) ? offers.commands[action.action] : undefined;
    if (row === undefined) return refuse('not-offered');
    if (row.executor === 'main') return refuse('no-ledger');
    const who = { member: channel.member, device: channel.device };
    // P5 O8 M6a: a `machine` act's claimed run reads and writes as the decision's reader (readers.ts), a draft its writer's own
    const dispatch = dispatchAs(this.ctx.dispatch, channel.client, decision.reader);
    // Taken before the decision (`receive`): nothing is awaited from the decision to the ledger's dispatch.
    const fingerprint = this.#fingerprints.get(m);
    if (fingerprint === undefined) return refuse('unavailable');
    // The gate hands the act on in a later continuation than its decision's, and no executor takes this decision again:
    // it is asked whether it still stands before any branch, and taken again once when it moved
    // (P5 O7 M5a's milestone review). Nothing is awaited from here to a branch's `accept()` but its own work, after
    // which the lane B and artifact branches ask again.
    if (WAKES_FIRST.has(action.action)) {
      if (action.action === WAKING_SEND && decision.stands?.() === false) return this.#again(m, refuse);
      accept();
      const release = this.#hold();
      try {
        const outcome = await (action.action === WAKING_SEND ? this.#pressed(channel, m, decision, fingerprint, dispatch) : this.#waited(channel, m, decision, fingerprint, dispatch));
        if (!channel.closed) channel.send(doneMessage(channel, action.opId, outcome));
      } finally {
        this.#finishWake(channel, m);
        release();
      }
      return;
    }
    // A re-enrollment or a handoff to a different engine session cannot complete a prefix already held. Folder
    // saves have the enrollment in their checked X7 binding. The operation's fingerprint stays the signed one's.
    let effective = action;
    const media = action.action === 'endpoint.mediaPart' || action.action === 'sminos.mediaCommit';
    if (media) {
      const ctx = this.ctx.standings?.();
      const held = ctx?.org();
      if (!ctx || !held) return refuse('unavailable');
      const word = await ctx.enrollments.word(held.org, channel.member, held.machine);
      if (channel.closed) return;
      const { context, args } = action;
      if (context?.lane !== 'A' || decision.target?.lane !== 'A' || context.session !== decision.target.session ||
          context.launch !== this.ctx.records.record(decision.target)?.launch) return refuse('context');
      const { part } = args as MediaPart;
      const id = createHash('sha256').update(JSON.stringify([word, context.session, context.launch, part.id])).digest('base64url');
      effective = { ...action, args: { ...args, part: { ...part, id } } };
    }
    let scoped: Record<string, unknown> | undefined;
    if (action.action === 'sheet.uploadPart' || action.action === 'files.writePart' || action.action === 'files.writeOutsidePart') {
      const ctx = this.ctx.standings?.();
      const held = ctx?.org();
      if (!ctx || !held) return refuse('unavailable');
      const word = await ctx.enrollments.word(held.org, channel.member, held.machine);
      if (channel.closed) return;
      const part = (action.args as CommandInput<'files.writePart'>).part;
      const id = createHash('sha256').update(JSON.stringify([word, action.action, decision.target, part.id])).digest('base64url');
      if (!decision.target) return refuse('unavailable');
      scoped = { ...action.args, ...(action.action !== 'sheet.uploadPart' && { engine: decision.target.session }), part: { ...part, id } };
    }
    if (decision.stands?.() === false) return this.#again(m, refuse);

    if (row.executor === 'sminos') {
      // Its own waits (its turn, sminos's admission query) end in the step the copy goes down: a decision that moved
      // meanwhile is taken again, as lane B's after its status read.
      // P5 O8 M6b: a record act on the session its decision placed it on (`no-session` past RL4's vocabulary: rl10/link.ts)
      const refusal = await this.#laneA.hand(channel, effective, who, fingerprint, () => decision.stands?.() !== false, decision.target);
      if (refusal === DECISION_MOVED) return media ? refuse('context') : this.#again(m, refuse);
      if (refusal !== null) return this.refused(channel, m, refusal);
      accept();
      return;
    }

    if (row.executor === 'endpoint') {
      accept();
      const release = this.#hold();
      try {
        const outcome = answered(await this.ctx.own.run(effective, who, fingerprint, channel));
        // RW10 G11: what came of a change to the setup is told only to one who still owns the machine
        let may: boolean | null | undefined;
        do may = (await this.ctx.own.told(action.action, channel.member))?.();
        while (may === null);
        channel.send(doneMessage(channel, action.opId, may === false ? { state: 'unknown', reason: 'owners-only' } : outcome));
      } finally {
        release();
      }
      return;
    }

    // The services' ledger covers both the engine change and its record. As for an engine act,
    // the sealed context must be that of the session whose rank was checked.
    if (action.action === 'mods.setSessionOverride') {
      const { context } = action;
      if (context?.lane !== 'B' || decision.target?.lane !== 'B') return refuse('malformed');
      if (context.engineSessionId !== decision.target.session) return refuse('context');
      const status = await dispatch('engine-host', 'session.status', { appSessionId: decision.target.appSessionId });
      if (channel.closed) return;
      if (!status.ok || !isObject(status.value) || status.value.launchId !== context.launchId || status.value.engineSessionId !== context.engineSessionId || ENDED.has(status.value.process)) return refuse('context');
      if (decision.stands?.() === false) return this.#again(m, refuse);
    }
    if (action.action === 'session.addDirectory') {
      if (action.context?.lane !== 'B' || decision.target?.lane !== 'B' || !decision.setup) return refuse('malformed');
      if (action.context.engineSessionId !== decision.target.session) return refuse('context');
    }
    if (row.executor === 'machine' || row.executor === 'pty-host') {
      // P5 O7 M5c: an artifact act's claim names the artifact authorization placed.
      const onArtifact = row.executor === 'machine' && row.target === 'artifact';
      if (onArtifact && decision.artifact === undefined) return refuse('malformed');
      // The question sheet's C6.1: a sheet act's claim names the session authorization placed, and its standing check is
      // prepared before anything is handed on
      const sheet = row.executor === 'machine' && row.target === 'sheet' ? (decision.target?.session ?? null) : undefined;
      if (sheet === null) return refuse('malformed');
      let standing: SheetStanding | undefined;
      if (sheet !== undefined) {
        try {
          standing = await this.#sheetStanding(channel.member, dispatch);
        } catch (error) {
          if (!(error instanceof SheetUnavailable)) throw error;
          this.ctx.log(`endpoint: a sheet act on channel ${channel.key} not admitted: ${error.message}`);
          return refuse('unavailable');
        }
        if (channel.closed) return;
      }
      // P5 O7 M5c review 1: a cancel goes to the machine only for a run its channel holds reserved; one of a send still
      // being decided waits on it (handed on in the step the send is admitted, refused `no-target` with the send)
      if (action.action === 'delivery.cancel') {
        const cancelled = runIdOf(action.args);
        if (cancelled === null || this.ctx.leases === undefined) return refuse('no-target');
        if (!this.ctx.leases.reserved(channel.client, cancelled)) {
          const waiting = { admit: () => this.execute(channel, m, decision), drop: () => refuse('no-target') };
          return this.ctx.leases.holdCancel(channel, cancelled, waiting) ? undefined : refuse('no-target');
        }
      }
      // A send's run id reserved for this channel and its artifact in the step it is handed on (leases.ts): one any
      // channel holds is `busy`, never moved to another artifact; freed when the machine says the run ended. Its cancel
      // waiting, if any, is handed on in that step, before the send.
      const runId = startedRun(action);
      if (runId !== null) {
        // Sign-in acts on the machine's account; its artifact places only a later cancel, not the sign-in itself.
        const artifactId = action.action === 'delivery.connect' ? (action.args as CommandInput<'delivery.connect'>).artifactId : decision.artifact?.artifactId;
        if (artifactId == null || this.ctx.leases?.reserveRun(channel, runId, artifactId, action.action === 'delivery.connect') !== true) return refuse('busy');
      }
      // RW9 F5: the folder a terminal is asked for, found by the machine's services as who asks may have it; the pty host
      // compares it once more as the terminal starts. Its refusal goes there too, so that an act that ran already is
      // answered from its ledger, whatever has become of the folder.
      let folder: PtySpawnPlacedInput['folder'] | undefined;
      if (action.action === 'pty.spawnIn') {
        const found = await this.#placed(action.args, decision, dispatch);
        if (channel.closed) return;
        if (found === null) return refuse('unavailable');
        if (decision.stands?.() === false) return this.#again(m, refuse);
        folder = found;
      }
      // The sheet's admission, in the step the act is accepted and sent: a decision that moved, or ranks that did, decide
      // the act again (once); the binding, the kind and the rank as they are now hold `converse`, or the act is `grade`
      // C8 (N28): a put goes with the keeper and generation it was judged on, set over whatever the device sent
      let judged: SheetKept | undefined;
      if (sheet !== undefined && standing !== undefined) {
        const verdict = standing(sheet, classFloor(channel.clientClass, 'converse'));
        if (decision.stands?.() === false || verdict.is === 'moved') return this.#again(m, refuse);
        if (verdict.is !== 'holds') return refuse(refusedAs(channel.clientClass, verdict));
        if (action.action === 'sheet.put' || action.action === 'sheet.uploadPart') judged = { keeper: verdict.keeper, keeperGen: verdict.keeperGen };
      }
      this.#pending.delete(m);
      accept();
      const release = this.#hold();
      let ended = false;
      const running = judged === undefined ? null : `${who.member}\n${action.opId}`;
      if (running !== null) this.#running.set(running, (this.#running.get(running) ?? 0) + 1);
      try {
        const kept = row.executor === 'pty-host' || KEPT_WITHOUT_ACTION.has(action.action) ? {} : { action };
        const target = onArtifact ? { target: artifactTarget(decision.artifact!) } : {};
        // P5 O7 M9: a setup act runs on the directory the setup policy checked, guarded by the asking member's opens; the
        // sealed action keeps what was signed. The project registry: its other args go as signed (`addFolder`'s `into` and
        // `own`, `relocate`'s row), and the acts that read in the directory take the opens (M9's review 1, F1).
        const setupInput = decision.setup === undefined ? (scoped ?? action.args) : { ...action.args, directory: decision.setup.directory, ...(OPENED_ACTS.has(action.action) ? { opened: decision.setup.opened } : {}) };
        const opened = decision.opened === undefined ? setupInput : { ...setupInput, opened: decision.opened }; // a link's (Fix 1c)
        const input = folder !== undefined ? placedInput(action.args as CommandInput<'pty.spawnIn'>, folder) : judged === undefined ? opened : { ...opened, judged };
        // the question sheet's C6.1 (N9): every machine act's claim says the asking device's class; `pty.op`'s takes none
        const claimed = row.executor === 'machine' ? { clientClass: channel.clientClass, ...(sheet === undefined ? {} : { sheet }) } : {};
        // RW9 F3: an act on a folder no session is in goes with who asks, as its reads do (calls.ts' `#folder`)
        // (F5's terminal goes to the pty host with the folder found for them already, above)
        // RW9 F6: a chat's start in one stays the command it was signed as, which the ledger, its proof and its late outcome read
        const asked =
          decision.folder === undefined || folder !== undefined ? { name: action.action, input }
          : action.action === 'session.spawn' ? { name: action.action, input: { ...action.args, by: decision.folder } }
          : { name: 'folder.acted', input: { command: action.action, input, by: decision.folder } };
        const op = { opId: action.opId, opCreated: action.opCreated, claim: { ...who, fingerprint, ...target, ...claimed }, ...asked, ...kept };
        // the question sheet's C6.1: a sheet act's dispatch that rejects is an outcome the machine never told (`unknown`),
        // held to its completion's check like any other: the door may have run, and nothing is sent again
        const unanswered = (error: unknown): HostResponse => {
          this.ctx.log(`endpoint: a sheet act on channel ${channel.key} was not answered: ${(error as Error).message}`);
          return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'not answered' } };
        };
        const answer = row.executor === 'pty-host' ? await dispatch('pty-host', 'pty.op', op) : sheet === undefined ? await dispatch('machine', 'machine.op', op) : await dispatch('machine', 'machine.op', op).catch(unanswered);
        // A pty host older than `pty.op` (adopted by a newer mawsd) knows no ledger: nothing ran, ask again later.
        // RW9 F5: a pty host from before this command (adopted while its terminals live) ran nothing, and won't until it is
        // replaced: said as such, where any other `unavailable` is worth asking again
        const outcome = folder !== undefined && predatesAct(answer) ? { state: 'done', result: { status: 'refused', reason: OLDER_TERMINALS } } : answer.ok ? answered(answer.value) : row.executor === 'pty-host' && answer.error.code === 'unknown_command' ? { state: 'refused', reason: 'unavailable' } : { state: 'unknown', reason: answer.error.code };
        // the run ended when its op did (its send answered) or never ran; anything else may still be running
        ended = answer.ok && isObject(answer.value) && (answer.value.state === 'done' || answer.value.state === 'refused');
        if (sheet !== undefined) {
          // C8 (N28): a put the keeper's move overtook, judged again on the keeper the door named and sent once more
          const moved = judged === undefined ? null : movedOf(outcome);
          if (judged !== undefined && moved !== null) {
            // the branch review: the second send's own entry, read without a tombstone and taken only where its claim is
            // this act's, for a copy the ledger answered from an earlier one. Its target is left out of the match: the
            // copy is placed on the keeper now, where the first was placed on the session it named then, and the member
            // and the action's fingerprint already say whose act it is. Told as the query tells it (its re-review): the
            // entry's own outcome, or `in-progress`; `in-progress` too while no entry is there and another copy of the act
            // still runs here, so it may still send; `unknown` for a lookup that failed or an entry left unfinished
            // (`expired`); and null, the first refusal final, only where the second send is known not to have run (no
            // entry and no other copy running, or another operation's entry, which refused it)
            const derived = async (): Promise<unknown> => {
              const uncertain = { state: 'unknown', reason: 'unavailable' };
              const found = await dispatch('machine', 'machine.opQuery', { opId: movedOpId(op.opId), opCreated: op.opCreated, tombstoneIfAbsent: false }).catch(() => null);
              if (found?.ok !== true || !isObject(found.value)) return uncertain;
              const entry = found.value;
              if (entry.state === 'not-received') return (this.#running.get(running!) ?? 0) > 1 ? { state: 'in-progress' } : null;
              const claim: Record<string, unknown> = { member: who.member, device: who.device, fingerprint, name: action.action };
              const mine = Object.keys(claim).every((field) => entry[field] === claim[field]);
              if (entry.state === 'done') return mine ? outcomeOf(entry.outcome) : null;
              if (entry.state === 'in-progress') return mine ? { state: 'in-progress' } : null;
              return uncertain;
            };
            const again = await this.#putMoved(channel, action.opId, sheet, outcome, judged, moved, dispatch, (pair) => dispatch('machine', 'machine.op', { ...op, opId: movedOpId(op.opId), input: { ...opened, judged: pair } }).catch(unanswered), derived);
            // M4's fix round: a second `moved` is the latest evidence of the keeper, judged as any (never a third send)
            if (again !== null) await this.#sheetDone(channel, action.opId, sheet, withoutMoved(again.outcome), dispatch, movedOf(again.outcome) ?? again.kept);
          } else await this.#sheetDone(channel, action.opId, sheet, outcome, dispatch);
        } else {
          const told = onArtifact ? (await this.#sessionSafe(who.member, action.action, outcome, dispatch))() : outcome;
          if (!channel.closed) channel.send(doneMessage(channel, action.opId, told));
        }
      } finally {
        if (running !== null) {
          const left = (this.#running.get(running) ?? 1) - 1;
          if (left > 0) this.#running.set(running, left);
          else this.#running.delete(running);
        }
        if (runId !== null) this.ctx.leases?.sendEnded(channel, runId, ended);
        release();
      }
      return;
    }

    // P5 O7 M5a: an artifact's write, under the engine host's ledger with the artifact as its target and no session.
    if (row.target === 'artifact') {
      if (decision.artifact === undefined) return refuse('malformed');
      // The gate hands the act on in a later continuation than its decision's, and the engine host's ledger checks no
      // standing: the decision is asked whether it stands in the step the act is accepted and sent, and taken again,
      // once, when it moved meanwhile, `unavailable` when it moved again (the lane B branch's rule).
      if (decision.stands?.() === false) return this.#again(m, refuse);
      accept();
      const release = this.#hold();
      try {
        const answer = await dispatch('engine-host', ARTIFACT_OP.name, {
          opId: action.opId,
          opCreated: action.opCreated,
          member: who.member,
          device: who.device,
          fingerprint,
          target: artifactTarget(decision.artifact),
          name: action.action,
          input: decision.setup && isSpaceWrite(action.action) ? { ...action.args, linkedDir: decision.setup.directory } : action.args,
        });
        if (answer.ok) this.ctx.engineHostLedger?.(answer.value);
        else if (answer.error.code === ARTIFACT_OP.predates) this.ctx.log(`endpoint: the engine host predates \`${ARTIFACT_OP.name}\`: \`${action.action}\` refused unavailable until it is replaced`);
        const outcome = answer.ok ? answered(answer.value) : answer.error.code === ARTIFACT_OP.predates ? { state: 'refused', reason: 'unavailable' } : { state: 'unknown', reason: answer.error.code };
        const told = (await this.#sessionSafe(who.member, action.action, outcome, dispatch))(); // taken, sent or not
        if (channel.closed) return;
        const message = doneMessage(channel, action.opId, told);
        if (decision.stands && (isSpaceWrite(action.action) || SESSION_NAMING.has(action.action))) sendArtifactAnswer(channel, message, decision.stands);
        else channel.send(message);
      } finally {
        release();
      }
      return;
    }

    // Lane B: the context the action was sealed for is the session's now, checked here and again at the claim.
    const context = action.context;
    const appSessionId = decision.target?.lane === 'B' ? decision.target.appSessionId : undefined;
    if (context?.lane !== 'B' || appSessionId === undefined) return refuse('malformed');
    if (DRAIN_REPLIES.has(action.action)) {
      // UX wave U9 (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M1): a completion of the engine host's
      // own request (a pane's answer) reads no status first. During a handover's drain the host that raised the request
      // still holds its call, and the supervisor sends the op there by the completion's route, while a status read waits
      // for the successor, which comes only once that call has settled. The claim checks the context against the session
      // in the host that holds the request; here, only that the action was sealed for the session authorization placed.
      if (context.engineSessionId !== decision.target?.session) return refuse('context');
    } else {
      const status = await dispatch('engine-host', 'session.status', { appSessionId });
      if (!status.ok) return refuse(status.error.code === 'host_unavailable' || status.error.code === 'timeout' ? 'unavailable' : 'context');
      const now = isObject(status.value) ? status.value : {};
      // The engine session authorization placed (the index's) must be the one running, else the index lags a change of it.
      if (now.engineSessionId !== decision.target?.session) return refuse('unavailable');
      if (now.launchId !== context.launchId || now.engineSessionId !== context.engineSessionId || ENDED.has(now.process)) return refuse('context');
    }
    // P5 O7 M8: a send's uploads read into its content here, so the engine host queues the blocks themselves
    // (send-uploads.ts); one the files service refuses is the act's `malformed`, and nothing is queued
    const read = action.action === 'session.send' ? await readSendUploads(action.args, appSessionId, dispatch) : { ok: true as const, args: action.args };
    if (!read.ok) {
      this.ctx.log(`endpoint: a send on channel ${channel.key} was refused ${read.reason}: ${read.why}`);
      return refuse(read.reason);
    }
    if (channel.closed) return;
    // The status read was awaited: the decision is asked whether it stands in the step the act goes to the ledger, and
    // taken again, once, when it moved meanwhile (authorize's own rule), `unavailable` when it moved again.
    if (decision.stands?.() === false) return this.#again(m, refuse);
    accept();
    // The host can change under an open channel. An older one would accept a user's file by path.
    if ((action.action === 'session.bash' || action.action === 'session.memoryAppend') && !this.ctx.engineHostLists?.(ENGINE_COMPOSER_ACTS_CAPABILITY)) {
      if (!channel.closed) channel.send(doneMessage(channel, action.opId, { state: 'refused', reason: 'unavailable' }));
      return;
    }
    // RW1: a Stop bound to its turn goes only to an engine host that checks the binding, asked now, after
    // every await; an older one would refuse the field, and nothing is sent to it unbound in its place (an artifact
    // write's `predates` rule: accepted, then refused `unavailable`, unrun, so the device can say why)
    if (action.action === 'session.interrupt' && isObject(read.args) && Object.hasOwn(read.args, 'presented') && this.ctx.engineHostLists?.(ENGINE_TURN_BOUND_STOP_CAPABILITY) !== true) {
      this.ctx.log(`endpoint: the engine host does not list \`${ENGINE_TURN_BOUND_STOP_CAPABILITY}\`: a turn-bound Stop on channel ${channel.key} refused unavailable, unrun`);
      if (!channel.closed) channel.send(doneMessage(channel, action.opId, { state: 'refused', reason: 'unavailable' }));
      return;
    }
    // RL2's request-bound answer: an answer bound to the request event its window showed goes only to an
    // engine host that compares it at its claim, asked now, after every await; an older one would refuse the field, and
    // nothing is sent to it unbound in its place (an artifact write's `predates` rule: accepted, then refused
    // `unavailable`, unrun, so the device can say why)
    if (action.action === 'session.answer' && isObject(read.args) && Object.hasOwn(read.args, 'presentedEventId') && this.ctx.engineHostLists?.(ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY) !== true) {
      this.ctx.log(`endpoint: the engine host does not list \`${ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY}\`: a request-bound answer on channel ${channel.key} refused unavailable, unrun`);
      if (!channel.closed) channel.send(doneMessage(channel, action.opId, { state: 'refused', reason: 'unavailable' }));
      return;
    }
    // RW10 G2: an app from before `point` can't say which conversation it restores files to, and the newer work would go
    if (action.action === 'session.rewindFiles' && isObject(read.args) && read.args.dryRun !== true && read.args.point === undefined) {
      const why: RewindFilesOutcome = { ok: false, enabled: true, message: 'Update MAWS on this Mac to restore this session’s files from here.', dryRun: false, changedFiles: null, insertions: null, deletions: null, skippedLinks: null };
      if (!channel.closed) channel.send(doneMessage(channel, action.opId, { state: 'done', result: why }));
      return;
    }
    const release = this.#hold();
    try {
      const answer = await dispatch('engine-host', 'host.op', {
        opId: action.opId,
        opCreated: action.opCreated,
        member: who.member,
        device: who.device,
        fingerprint,
        name: action.action,
        input: read.args,
        context: { launchId: context.launchId, engineSessionId: context.engineSessionId },
        ...(action.requestDigest === undefined ? {} : { requestDigest: action.requestDigest }),
      });
      if (answer.ok) this.ctx.engineHostLedger?.(answer.value);
      channel.send(doneMessage(channel, action.opId, answer.ok ? answered(answer.value) : { state: 'unknown', reason: answer.error.code }));
    } finally {
      release();
    }
  }

  /**
   * C8 (N28): a put the door refused as judged for a keeper that no longer keeps the record. It is judged again at
   * `converse` on the newer of the keeper the door named and the record's now (`moved` prepares the check again, once);
   * where it holds on another pair than the one it was sent with, it is sent once more (`send`) with that pair, and its
   * outcome is the act's, a second `moved` among them (no third send); where it holds on the same pair, nothing is sent and
   * the first outcome stands. Null: the caller does not stand on the keeper, and has been told what one who lost its
   * standing is told (nothing goes to the machine again). The branch review: the same pair means the ledger answered
   * this copy from an earlier one (a reseal), whose second send may have run: its own entry (`derived`) is the act's
   * outcome where there is one, and the door is not asked.
   */
  async #putMoved(channel: RemoteChannel, opId: string, sheet: string, first: unknown, judged: SheetKept, moved: SheetKept, dispatch: EndpointServices['dispatch'], send: (kept: SheetKept) => Promise<HostResponse>, derived: () => Promise<unknown>): Promise<{ outcome: unknown; kept: SheetKept } | null> {
    const floor = classFloor(channel.clientClass, 'converse');
    let verdict: SheetVerdict = { is: 'moved' };
    for (let attempt = 0; attempt < 2 && verdict.is === 'moved'; attempt++) {
      try {
        verdict = (await this.#sheetStanding(channel.member, dispatch))(sheet, floor, moved);
      } catch (error) {
        this.ctx.log(`endpoint: a put the keeper's move overtook on channel ${channel.key} not judged again: ${(error as Error).message}`);
        verdict = { is: 'unavailable' };
      }
    }
    if (verdict.is !== 'holds') {
      if (!channel.closed) channel.send(doneMessage(channel, opId, { state: 'unknown', reason: verdict.is === 'moved' ? 'unavailable' : refusedAs(channel.clientClass, verdict) }));
      return null;
    }
    const kept: SheetKept = { keeper: verdict.keeper, keeperGen: verdict.keeperGen };
    if (kept.keeper === judged.keeper && kept.keeperGen === judged.keeperGen) return { outcome: (await derived()) ?? first, kept };
    const answer = await send(kept);
    return { outcome: answer.ok ? answered(answer.value) : { state: 'unknown', reason: answer.error.code }, kept };
  }

  /** The question sheet's C6.1: a sheet act's standing check for `member`, over the act's own dispatch. */
  #sheetStanding(member: string, dispatch: EndpointServices['dispatch']): Promise<SheetStanding> {
    return prepareSheetStanding(member, { ranks: (who) => this.ctx.ranks(who), dispatch, bindings: this.ctx.bindings, records: this.ctx.records });
  }

  /**
   * The question sheet's C6.1 (N22): a sheet act's `done`, a publication of its own. The check is prepared once the
   * machine answered, and judged in the step `done` is sent: the outcome as the ledger said it to a sender who views the
   * session; `{state: 'unknown', reason: 'grade'}` to one below `view`; `unavailable` while the bindings cannot be read,
   * or when the ranks moved twice. Nothing goes to the machine again whichever: the door ran once. C8: `kept`, the pair a
   * put sent again went with, judged as an answer's (the newer of it and the record's).
   */
  async #sheetDone(channel: RemoteChannel, opId: string, session: string, outcome: unknown, dispatch: EndpointServices['dispatch'], kept?: SheetKept): Promise<void> {
    const unknown = (reason: string) => ({ state: 'unknown', reason });
    const send = (told: unknown) => void (channel.closed || channel.send(doneMessage(channel, opId, told)));
    for (let attempt = 0; attempt < 2; attempt++) {
      let standing: SheetStanding;
      try {
        standing = await this.#sheetStanding(channel.member, dispatch);
      } catch (error) {
        // whatever failed, the standing cannot be judged: nothing of the sheet, nor of the failure, is told
        this.ctx.log(`endpoint: a sheet act's outcome on channel ${channel.key} not told: ${(error as Error).message}`);
        return send(unknown('unavailable'));
      }
      // M4's fix round 2: judged on the record as the disk holds it at the hand-over too (the newer of it and `kept`); fix
      // round 3: a record that cannot be verified then is judged on nothing older (an adoption may have overtaken both
      // the inventory and the door's evidence): `unavailable`, and the door is not asked again
      let now: SheetKept;
      try {
        now = await verifiedSheet(session, dispatch);
      } catch (error) {
        if (!(error instanceof SheetUnavailable)) throw error;
        this.ctx.log(`endpoint: a sheet act's outcome on channel ${channel.key} not told: ${error.message}`);
        return send(unknown('unavailable'));
      }
      const latest = kept !== undefined && kept.keeperGen > now.keeperGen ? kept : now;
      const verdict = standing(session, classFloor(channel.clientClass, 'view'), latest);
      if (verdict.is === 'moved') continue;
      return send(verdict.is === 'holds' ? outcomeAsSeen(standing, outcome, classFloor(channel.clientClass, 'view')) : unknown(refusedAs(channel.clientClass, verdict)));
    }
    send(unknown('unavailable'));
  }

  /** An act whose decision moved before it was handed on: decided again, once, through the gate; then `unavailable`. */
  #again(m: ActMessage, refuse: (reason: RefusalReason) => void): void {
    const again = this.#decideAgain.get(m);
    this.#decideAgain.delete(m);
    return again === undefined ? refuse('unavailable') : again();
  }

  /**
   * P5 O7 M5a2 fix wave 1: an artifact act's outcome as the sender may be told it, its result's sessions they don't view
   * withheld (session-safe.ts), made as it is sent; one the spine can't place is `unknown` (the device asks by `query`).
   */
  async #sessionSafe(member: string, name: string, outcome: unknown, dispatch: EndpointServices['dispatch']): Promise<() => unknown> {
    if (this.ctx.sessionSafe === undefined || !isObject(outcome) || outcome.state !== 'done') return () => outcome;
    try {
      const projected = await this.ctx.sessionSafe.prepare(member, name, outcome.result, dispatch);
      return () => {
        const result = projected();
        return result.ok ? { ...outcome, result: result.output } : { state: 'unknown', reason: 'unavailable' };
      };
    } catch (error) {
      this.ctx.log(`endpoint: the result of \`${name}\` could not be told: ${(error as Error).message}`);
      return () => ({ state: 'unknown', reason: 'unavailable' });
    }
  }

  #track(run: Promise<unknown>): void {
    this.#inflight.add(run);
    void run.finally(() => this.#inflight.delete(run));
  }
}
