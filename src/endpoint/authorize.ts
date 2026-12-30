// Authorization at the endpoint (O10 M5; RL §5.5, §5.6, §5.10, §6.3; Interfaces §G): every `call`, `act`, `query` and
// `sub` a remote device sends is decided here, by one function, before anything runs. The executing sides (M7's ledgers,
// M8's reads and subscriptions) see only what it let through.
//
// A command is decided in this order, the first refusal answering:
//   1. it is in the offer table (`not-offered`), as the kind of request its row is: a call of an act is `act-required`,
//      an act of a call `not-offered`; an action names this org, this machine and the channel's own device (`malformed`);
//      P5 O7 M9: an `owners` row (the remote setup's) is asked by one of the machine's owners as the head now gives them
//      (`owners-only` for anyone else, a grant-holder included), before its grade is read;
//   2. it has a grade (`ungraded`), never a routing class (`grade`: no caller holds one); a registry command's input
//      holds to its schema (`malformed`);
//   3. the caller's class: a `web-cards` device reads listings and answers on its member's own sessions, nothing else
//      (`class`);
//   4. the caller's standing at the command's floor: a session rank on the session its target rule reads (`no-target`
//      when it names none, `grade` below it, or on a session this machine can't place; `list`-graded machine reads need
//      none), a machine grade among the member's rights (`grade`). Nothing of a session is read for a caller below its
//      floor, so a refusal says nothing of whether a session exists: a lane B session whose live engine session isn't
//      its recorded one is `unavailable` only after the caller's rank on the recorded one (P5 O7 M4, fix wave 1); then,
//      for the `checkout` rule (P5 O7 M4), the input's path within the session's checkout, and for the `task-list` rule
//      (P5 O7 M8), the input's list the session's own (`no-target`; `unavailable` when the session moved to another
//      engine session since it was placed); and (the UX wave, U9 M2) for a fork, whose floor is a right on the machine,
//      `view` on its source as well (`grade`);
//   5. a by-effect command's rule gives the grade its input takes (`no-rule`), held to the floor, and the standing is
//      checked again at it; a call is a read, so anything graded above `view` must come as an act (`act-required`);
//   6. the machine's policy: a head too old stops every action but a delivered state (`state-too-old`), read-only
//      refuses everything graded above `view` (`read-only`), and a spawn (every `spawn`-graded row with the `machine`
//      target: `sminos.spawn`, and from P5 O7 M4 `session.spawn`) is held to the ceiling, the known checkouts and its
//      allowed fields (`ceiling`, `unknown-checkout`, `spec-field`; P5 O7 M9: `session.spawn`'s `trust` one of them for a
//      machine owner alone, and 2026-11-06 its `checkout: '~'`, the home), and (P5 O7 M9) a setup row naming a directory to the setup policy (`no-folder`,
//      `outside-home`, `symlink-escape`, `protected`: policy.ts' `setupRefusal`), never to the spawn guard, its checked
//      directory the decision's (`setup`), which the executor acts on;
//   7. what the class may say: a web-cards answer only takes or refuses what is pending (`class`);
//   8. presence: a web-cards action's WebAuthn assertion, a native action's step-up where RL §5.6 asks for it
//      (`step-up`).
// A decision reads the host and the sources asynchronously, so it is taken against what it read: when the head, the
// certificates, the policy, the grants or a record it read moved meanwhile, it is taken again, once, against the state
// now; moved again, it is `unavailable`. Presence is checked last, once, on the decision that stood (a WebAuthn counter
// is spent by its check).
// A `stream` (P5 O7 M3) is decided as a query is, over the binding the act it opens under stored (`#stream`): the act's
// own decision stood when it ran, and only what can change since (the member's machine grade, the device, the policy) is
// asked again.
// The endpoint's own actions (`endpoint.grant`, `endpoint.state`) carry their authority in their signatures and take no
// grade. A `sub` takes `view` on its session, or ownership for the `cards` view, and a feed (P5 O7 M4) one the offer
// table lists: a session's `checkout` feed takes `view` on it, the machine's `attention` feed (M6) `list`, which every
// member holds, for any device but a web-cards one; a `query` is answered only to the member
// who sent the operation, while they still hold `view` on its stored target (M7 brings the binding), and to a web-cards
// device only for what its class may do on a session its member owns.
//
// P5 O7 M2: the reads a decision makes on the machine (a lane B session's placement, a pending request's kind) carry the
// asking channel's `ClientRef` (`Who.client`), as its executors' do. A lane B session is placed by the machine's index and
// bound to the engine session the engine host runs for it now (targets.ts): a request the index's engine session would
// authorize while the host runs another is `unavailable`.
//
// P5 O12 M11 (docs/doperpowers/plans/2026-10-27-p5-o12-sminos-owners.md, M11's Decisions): the spawner as owner. A lane
// B session a remote member spawned (the spine record's `launchedBy`, written once by `session.spawn`) is that member's
// from its first second, before sminos's record of it reaches this endpoint: for a lane B target the record source holds
// nothing for, of an app session it has never seen a record for (`handedOff`, kept on disk), the record read is the
// bridge, `{owners: [the spawner], access: 'private'}`, so the spawner holds the session and nobody else does (the
// machine's owners included, as on a session with no record). Once a record was seen, it decides, and a missing one is
// `grade` for everyone; a first record the endpoint holds early, while the engine host says whether it is a hidden
// prestart's, is not yet seen in this process until it is processed or dropped (members.ts; the prestart plan's
// Decision Log 21), so the bridge stands through the hold. The spawner comes from the spine record placement read (a
// query's, from its placement in queries.ts), kept in the decision's reads: every reader of the record in one decision
// sees the same answer, and the bridge's standing is part of what `recordsMoved` compares, so a record arriving
// mid-decision (or a hold settling) takes the decision again.
//
// P5 O7 M6: the `each-session` rule's second half (`ranks`). A row it governs is admitted at step 4 at `list`, for the
// machine; what it answers is then cut per session, at the registry's grade, by a check that reads the session's record
// when it is asked, with the machine's owners as the head now gives them: the cut and the answer's sending happen in one
// synchronous step, so a record change can't come between them.
//
// P5 O7 M5a (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5 "The `artifact` target rule"): the `artifact`
// rule at step 4. A member who is one of the machine's owners stands on every artifact, read before any link is placed;
// anyone else's standing is artifacts.ts' `holdsArtifact` over the links targets.ts placed, each linked session's record
// read through this decision's `Reads` (so the bridge's standing is read with the record's, and `recordsMoved` takes the
// decision again when a record arrives mid-decision), the placement through the channel's cache (`ArtifactRanks`), a
// cached entry dropped mid-decision moving it as a record does. An unknown artifact is `grade`. The decision's target is
// the artifact (`Decision.artifact`), which actions.ts writes into the act's claim and a query reads back (`#query`).
// A by-effect rule may read an artifact's standing too (`copyAsset`'s `from`, by-effect.ts). Step 2 holds every registry
// command's input to its schema, a row with its own grade too (M5a's `library.list` and `library.spaces`); an act's input
// is the request's, which the gate decoded from the bytes codec's tagged form for a device that listed `rl2.bytes`.
//
// P5 O7 M5b (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5 "The read open"): a `stream` whose name is a
// stream row of the offer table (`artifacts.fetch`, `documents.open`) is a read open, which names no act: it is decided
// by the eight steps as a call is, its input the open's kind fields (held to the row's `accepts`, `malformed`), standing
// through the row's target rule, the effect's grade (an `edit` document `manage`), policy (`read_only` refuses one graded
// above `view`, `read-only`), and, in place of presence, the device still the head's (`removed`): no step-up, since nothing
// a stream row admits needs one. Its decision says whether it stands (`stands`), as an act's does: the stream's opening
// asks it in the step it publishes the stream, and its re-checks ask it at a record change or a relink (streams.ts).
// Any other `stream` is the act open's binding (`#stream`, above).
//
// P5 O8 M6b (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M6b): a row offered only under a capability of the
// machine's sminos (`OfferRow.sminos`: the record acts, under `record`) is, at step 1, `not-offered` while the connected
// sminos's hello doesn't advertise it, and `unavailable` while none is connected; its `record` target rule places a lane B
// session through RL10's members join (`AuthorizeContext.members`, targets.ts).
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q3; V1, V3, V4): while the
// endpoint serves the phone's sheet (`AuthorizeContext.sheetCards`), a `web-cards` device may also call `sheet.body` for
// a reference (`of: {ref}`; any other form is `class` at step 3, from the input alone) and act `sheet.put`, and query
// its put. On a `sheet` row its floor is ownership, judged at step 4 and not 7: every answer short of ownership is
// `class` by the same reads (a session it holds nothing on, one it views or converses with, one it holds at `manage` by a
// share, an id the resolver places nowhere after the owners read C6.1 put there), so no refusal's reason or path differs
// for it by anything but ownership; the policy's refusals and the assertion's `step-up` are an owner's alone. A refusal
// reached past the floor carries `own` (`PastFloor`), so its executor judges ownership again as it sends it.
import type { FolderAsker } from '@shared/ipc/schema/folder'; // RW9 F1
import { isMachineFeedSub, machineOwners, type Action, type Certificates, type DeviceClass, type OrgState, type RefusalReason, type Right, type SessionRef, type SubMessage } from 'org-protocol';
import { MACHINE_CUSTOMIZE_ACT } from '@shared/customized/act';
import { WAKING_SEND } from '@shared/sessions/waking'; // RW10 G2
import { DRAIN_REPLIES } from '@shared/host/host-supervisor'; // UX wave U9: a completion's act, placed by its record
import type { ClientRef, Reader } from '@shared/ipc/client';
import { gradeOf as declaredGrade, type Grade, type GradeSpec, type MachineGrade, type SessionRank } from '@shared/ipc/grades';
import { REGISTRY, type WireRegistry } from '@shared/ipc/registry';
import { isSpaceWrite } from '@shared/ipc/names/spaces';
import { holdsArtifact, type ArtifactRanks, type PlacedArtifact } from './artifacts';
import { BY_EFFECT, NO_RULE, QUESTION_REQUESTS, type EffectReads } from './by-effect';
import { machineOwnerMembers } from './grants';
import { higher, isMachineGrade, isRoutingClass, isSessionRank, owns, rankAtLeast, sessionRank } from './grades';
import { OFFERS, TERMINAL_ROWS, type OfferRow, type Offers } from './offers';
import { sessionOf } from './whose-session';
import { aboveCeiling, MachineSetup, SETUP_DIRECTORY_COMMANDS, spawnRefusal, type Policy } from './policy';
import { readerOf } from './readers';
import { dispatchAs, type EndpointServices } from './services';
import { refusedAs, UNREAD } from './sheet-standing';
import type { CheckoutSource, RecordSource, SessionRecord, SessionTarget } from './sources';
import { Assertions, deviceOf, stepUpRequired, verifyDeviceStepUp } from './step-up';
import { artifactShortCut, CheckoutBounds, ownTaskList, placeArtifact, resolveSubscription, resolveTarget, withinCheckout, type HeldNames, type Placement, type Placing, type RecordMembers, type Resolved, type SheetPlacement, type Spawner } from './targets';

/**
 * `session`: a call's own (P5 O7 M4, RL2's `call.session`), which the `checkout` target rule reads. A `stream` (P5 O7 M3)
 * names the act its stream opens under, its `input` the binding that act's ledger stored (`StreamBinding`); or (P5 O7
 * M5b) a stream row, its `input` the read open's kind fields.
 */
export type AuthorizeRequest = { kind: 'call' | 'act' | 'query' | 'sub' | 'stream'; name: string; input: unknown; action?: Action; session?: SessionRef };
/** `client`: the asking channel's ref (P5 O7 M2), absent for the endpoint's own re-checks. */
export type Who = { member: string; device: string; clientClass: DeviceClass; client?: ClientRef };
/** `artifact` (P5 O7 M5a): the artifact an `artifact`-rule request was decided on (null: the orphan form). */
/**
 * A decision. An act's admission's `stands` says, synchronously, whether what it was taken on stands still (the records and
 * placements it read, the head, the policy): an executor that must await something between the decision and the effect
 * (a lane B act's status read) asks it in the step it hands the act on.
 */
/** The acts that read in their row's folder, which names no directory the setup policy checks: they take the asker's opens. */
const ROW_FOLDER_ACTS: ReadonlySet<string> = new Set(['session.projects.link', 'session.projects.remove']);
// `opened` (M9's review 1, Fix 1c): the asking member's opens for an act that reads in a folder it names by its row, not
// by a directory the setup policy checks (`session.projects.link`, `remove`)
export type Decision = { ok: true; target?: SessionTarget; artifact?: ArtifactTarget; setup?: SetupTarget; folder?: FolderAsker /* RW9 F1 */; opened?: string[]; missing?: true /* the session's own folder, which is not there (`withinCheckout`) */; reader?: Reader; stands?: () => boolean } | { ok: false; reason: RefusalReason; pastFloor?: PastFloor; settling?: true /* RW8: `unavailable` for that alone (`#noStanding`), and only until sminos has said whose the sessions are: the gate holds a read for it */ };
/**
 * The question sheet's C6.1: a sheet row's refusal reached past the floor (the policy's `read-only`, and any later): the
 * session and the rank the request had passed, on the placement the decision read. That placement can be stale by the
 * time the refusal is sent (the binding moved), so its executor judges the standing again as it sends it (actions.ts).
 */
// C6.3: `own`, a phone's request, judged again at ownership (sheet-standing.ts' `classFloor`) and not at the rank
export type PastFloor = { session: string; grade: SessionRank; own?: true };
/** P5 O7 M9: a setup row's directory as the setup policy resolved and checked it, which its executor acts on (never the input's spelling). */
// `opened`: the asking member's opens, which the machine's guard reads by (never another member's; M9's review)
export type SetupTarget = { directory: string; opened: string[] };
export type ArtifactTarget = { artifactId: string | null };
/**
 * What an executing side stored for an operation (M7): a query's `input`, its `name` the operation's. P5 O12 M11:
 * `launchedBy`, the spawner the placement of a lane B target read from the spine's record. C6.3 (V5): `sheet`, a sheet
 * act the phone's class queries, by its stored engine session; `target` is then its placement now, null where it places
 * nowhere.
 */
export type QueryBinding = { member: string; target: SessionTarget | null; launchedBy?: Spawner; artifact?: ArtifactTarget; sheet?: string };
/** The sender an act's ledger stored, which a stream opened under the act (or kept open) is authorized against. */
export type StreamBinding = { member: string; device: string };
/** A lane A session as the `session` target rule places it: its engine session id, which keys sminos's record. */
export type LaneASession = { target: Extract<SessionTarget, { lane: 'A' }> };
/**
 * P5 O7 M6: a member's standing on any lane B session, checked synchronously against its record as it stands when asked.
 * `current`: whether the head and everything else the machine's owners were read against still stand; a check made once
 * it doesn't holds nothing, and its holder reads the ranks again.
 */
export type SessionRanks = {
  /**
   * P5 O8 M7b: or a lane A session by its engine session id, as the `session` rule places one (sminos's record). The
   * question sheet's C6.1: or the sheet resolver's placement (targets.ts' `sheetPlacement`), a null one holding nothing.
   */
  holds(placement: Placement | LaneASession | SheetPlacement, grade: SessionRank): boolean;
  /**
   * The question sheet's C7 (a sheet pair's visibility, channel-view.ts): whether a lane's rule applies to the placed
   * session at all, a fact of the session and never of the member: a record ranks it (`holds`'s), or, on lane B, sminos
   * holds a lane B member of its engine session whose record is withheld under the app session for want of a durable
   * hand-off mark (it applies, and `holds` fails). False for a null placement or once not `current`. A ranks object
   * without it places nothing.
   */
  placed?(placement: Placement | LaneASession): boolean;
  /**
   * The question sheet's C6.3 (V2): whether the member owns the placed session (one of its owners, or of the machine's
   * where its record names `@machine`; a share at `manage` is not ownership), read as `holds` reads; false for a null
   * placement or once not `current`. A ranks object without it owns nothing.
   */
  owns?(placement: Placement | LaneASession | SheetPlacement): boolean;
  /**
   * RW10 X8 (whose-session.ts): the launch of the terminal session sminos holds under an engine session (`launch` null: its
   * bridge names none), a fact of the session and never of the member; null for none, or once not `current`. A ranks
   * object without it knows of none.
   */
  terminal?(engineSession: string): { launch: string | null } | null;
  /** RW10 X8: whether sminos holds a record of an engine session now, of either lane, or can't be told to hold none; no answer to whether it ever had one. */
  recorded?(engineSession: string): boolean;
  /** RW10 X8 (earlier.ts): of an engine session sminos has dropped, whether its statement makes it this member's; absent, it makes none. */
  ended?(engineSession: string): boolean;
  /** X9: prepared only for history reads. No argument means this endpoint. */
  theirsAlone?(machine?: string): boolean;
  /** P5 O7 M5a: whether the member is one of the machine's owners (the `artifact` rule's short cut), while `current`. */
  ownsMachine(): boolean;
  /** RW10 G11: whether the member is one of its *member* owners, as an `owners: 'member'` row asks, while `current`; absent, nobody is. */
  ownsItself?(): boolean;
  /** P5 O7 M5c: whether the member holds the machine grade (a right: an owner's, or a grant's), while `current`. */
  holdsRight(grade: MachineGrade): boolean;
  current(): boolean;
};

export type AuthorizeContext = {
  alone?(member: string, now: number): Promise<(machine?: string) => boolean>;
  ref(): string | null;
  /** The head now, its certificates, and whether it is too old for actions (M2's backstop); null while none is held. */
  org(): { head: OrgState; certificates: Certificates; tooOld: boolean } | null;
  /** The member's machine grades: all three for an owner, else what a grant in force gives (grants.ts). */
  rights(member: string): Promise<readonly Right[]>;
  policy(): Policy;
  /** The machine's `defaultMode`, which the ceiling `settings` reads. */
  settingsMode(): string;
  records: RecordSource;
  checkouts: CheckoutSource;
  /** Lane B sessions' checkout bounds (the `checkout` rule; P5 O7 M4), shared with the checkout feed; its own if none. */
  checkoutBounds?: CheckoutBounds;
  dispatch: EndpointServices['dispatch'];
  /** What a decision can't be taken on and why, beyond its refusal (a lane B session the spine failed to place). */
  log(line: string): void;
  /** The origin the web-cards code is served from (the hub's), and the counters kept per credential. */
  webauthn: { origin(): string | null; counter(credentialId: string): number; setCounter(credentialId: string, counter: number): void };
  /** What else a decision rests on that can change under it (the grant ledger), compared by identity. */
  stamp?(): unknown;
  /** P5 O7 M5a: the `artifact` rule's placements, kept per channel; absent, each decision reads its own. */
  artifacts?: ArtifactRanks;
  /** P5 O7 M5c: the leases and runs each channel holds, by which a lease's or a run's command names its artifact (leases.ts). */
  leases?: { lease(client: ClientRef, leaseId: string): string | null; run(client: ClientRef, runId: string): string | null; consents?(client: ClientRef, runId: string): boolean };
  /** P5 O7 M9: the setup policy's home and the folders each member opened (policy.ts); absent, this process's home. */
  setup?: MachineSetup;
  /** RW9 F1: a member owner's enrollment word and opened folders, as the services take them; null while they can't be told. */
  folderAsker?(member: string): Promise<FolderAsker | null>;
  /**
   * P5 O8 M6b: what the connected sminos's RL10 hello advertised, null while none is connected (`OfferRow.sminos`); absent,
   * none is.
   */
  sminos?(): readonly string[] | null;
  /** P5 O8 M6b: RL10's members join, which the `record` rule places a lane B session through (targets.ts). */
  members?: RecordMembers;
  /**
   * The question sheet's C6.3 (V10): the endpoint serves the phone's sheet (`rl2.sheet-cards` not withheld), so the
   * `web-cards` class may name `sheet.body` and `sheet.put` and query its put. Absent or false, its sets are C6.1's.
   */
  sheetCards?: boolean;
  /** The suites' seams: another offer table, grade declaration or registry (a fixture namespace). */
  offers?: Offers;
  gradeOf?(name: string): GradeSpec | undefined;
  registry?: WireRegistry;
};

/** What a web-cards device may ask for at all (RL §5.10); its sessions and answers are checked further below. */
const WEB_CARDS: ReadonlySet<string> = new Set(['endpoint.listings', 'session.answer', 'sminos.answer', 'sminos.decide']);
/** The question sheet's C6.3 (V3): the class's sets while the endpoint serves the phone's sheet. */
const WEB_CARDS_SHEET: ReadonlySet<string> = new Set([...WEB_CARDS, 'sheet.body', 'sheet.put']);

class Refused extends Error {
  constructor(readonly reason: RefusalReason) {
    super(reason);
  }
}

const refuse = (reason: RefusalReason): Decision => ({ ok: false, reason });
/** A decision that stands but for presence, checked once it is known to have been taken against the state now. */
type Standing = { decision: Decision; presence?: () => Promise<Decision> };
const decided = (decision: Decision): Standing => ({ decision });
/** A refusal for want of a standing: `reason` is `unavailable` there only while the machine settles (`#noStanding`). */
const standless = (decision: Decision): Decision => (!decision.ok && decision.reason === 'unavailable' ? { ...decision, settling: true } : decision);
/** The part of a record a decision rests on. */
/** UX wave U9 (M2): the rows that fork their target session, which the caller must also view (step 4). */
const FORKS: ReadonlySet<string> = new Set(['session.fork', 'side.thread.open']);
const standingOf = (record: SessionRecord | null) => (record === null ? null : JSON.stringify([record.owners, record.access ?? 'listed', record.shares ?? [], record.policyRev]));
// C6.3 (the branch review): a decision's reads write nothing (`peek`), so no caller, below the floor or not, causes a write
const peekRecord = (records: RecordSource, target: SessionTarget): SessionRecord | null => (records.peek !== undefined ? records.peek(target) : records.record(target));
/**
 * P5 O12 M11: the record a decision reads of `target`: the source's, else, for a lane B session spawned by `launchedBy`'s
 * member whose app session the source has never seen a record for, the bridge, its spawner its only owner.
 */
function recordOf(records: RecordSource, target: SessionTarget, launchedBy: Spawner | undefined): SessionRecord | null {
  const record = peekRecord(records, target);
  if (record !== null || target.lane !== 'B' || launchedBy === undefined) return record;
  if ((records.peekHandedOff !== undefined ? records.peekHandedOff(target) : records.handedOff?.(target)) !== false) return record;
  return { session: target.session, lane: 'B', owners: [launchedBy.member], access: 'private' };
}
const QUERYABLE_BY_WEB_CARDS: ReadonlySet<string> = new Set(['session.answer', 'sminos.answer', 'sminos.decide']);
const QUERYABLE_BY_WEB_CARDS_SHEET: ReadonlySet<string> = new Set([...QUERYABLE_BY_WEB_CARDS, 'sheet.put']);
/** C6.3 (V4): a `sheet.body` input naming a reference by its hash (`of: {ref}`), the one form the phone's class may ask. */
const namesReference = (input: unknown): boolean => isObject(input) && isObject(input.of) && typeof input.of.ref === 'string';
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One decision's reads, each made at most once, and the records it read. */
class Reads implements EffectReads {
  #owners: Promise<string[]> | null = null;
  readonly #pending = new Map<string, Promise<string | null>>();
  readonly #records = new Map<string, { target: SessionTarget; launchedBy?: Spawner; standing: string | null }>();
  /** A record this decision read twice and found standing otherwise the second time. */
  #readOtherwise = false;
  /** P5 O7 M5a: whether each cached artifact placement this decision read still stands. */
  readonly #artifacts: Array<() => boolean> = [];
  /** The machine's `defaultMode` as this decision first read it for a `settings` ceiling; null while it read none. */
  #settingsMode: string | null = null;

  constructor(
    private readonly ctx: AuthorizeContext,
    private readonly org: { head: OrgState; certificates: Certificates },
    private readonly ref: string,
    private readonly now: Date,
    private readonly who: Who,
    /** The machine as this decision reads it: on behalf of the asker. */
    readonly dispatch: EndpointServices['dispatch'],
  ) {}

  /** How this decision places a lane B session (`live`: targets.ts' `Placing`), or an artifact (through the cache). */
  placing(live: boolean, byRecord = false): Placing {
    const held = this.held();
    const { members } = this.ctx;
    // the question sheet's C6.1: the `sheet` rule reads a session's kind from the same record source as every rank
    return { dispatch: this.dispatch, log: (line) => this.ctx.log(line), live, ...(byRecord && { byRecord }), artifact: (artifactId) => this.artifact(artifactId), ...(held === undefined ? {} : { held }), ...(members === undefined ? {} : { members }), records: this.ctx.records };
  }

  /** P5 O7 M5c: the leases and runs the asking channel holds (none for the endpoint's own re-checks, which name the artifact). */
  held(): HeldNames | undefined {
    const { leases } = this.ctx;
    const client = this.who.client;
    if (leases === undefined || client === undefined) return undefined;
    return { lease: (leaseId) => leases.lease(client, leaseId), run: (runId) => leases.run(client, runId) };
  }

  /** P5 O7 M5a: the artifact's placement, through the channel's cache. */
  async artifact(artifactId: string): Promise<Resolved> {
    const placing: Placing = { dispatch: this.dispatch, log: (line) => this.ctx.log(line) };
    if (this.ctx.artifacts === undefined) return placeArtifact(artifactId, placing);
    const placed = await this.ctx.artifacts.of(this.who.client, artifactId, placing);
    this.#artifacts.push(placed.current);
    return placed.resolved;
  }

  /**
   * The machine's `defaultMode`, which a `settings` ceiling reads (observation set 4's review): kept, so the decision
   * stands only while it reads the same (`ceilingMoved`) and a second reading otherwise moved under it.
   */
  settingsMode(): string {
    const mode = this.ctx.settingsMode();
    if (this.#settingsMode === null) this.#settingsMode = mode;
    else if (mode !== this.#settingsMode) this.#readOtherwise = true;
    return mode;
  }

  /** Whether the `defaultMode` this decision read for its ceiling reads otherwise now (read again only when it was read). */
  ceilingMoved(): boolean {
    return this.#settingsMode !== null && this.ctx.settingsMode() !== this.#settingsMode;
  }

  /** Whether a cached artifact placement read here was dropped since (a relink, a record, a head). */
  artifactsMoved(): boolean {
    return this.#artifacts.some((current) => !current());
  }

  /**
   * P5 O7 M5a: whether the member holds `grade` on the placed artifact (artifacts.ts' predicate): as one of the machine's
   * owners, or on a linked session, its record read here.
   */
  async holdsArtifact(artifact: Pick<PlacedArtifact, 'sessions' | 'orphan'>, grade: SessionRank): Promise<boolean> {
    const owners = await this.owners();
    const member = this.who.member;
    // each read here whatever its kind, so that a record of the other kind arriving mid-decision moves it
    const held = (s: PlacedArtifact['sessions'][number]) => {
      const terminal = this.record({ lane: 'A', session: s.target.session });
      const target = sessionOf(s.target, terminal !== null);
      return target.lane === 'A' ? terminal : this.record(target, s.launchedBy);
    };
    return holdsArtifact(artifact, owners.includes(member), (s) => rankAtLeast(sessionRank(held(s), member, owners), grade));
  }

  /** 2026-12-23 (targets.ts' `terminal`): whether `engineSession` is a terminal session's the asker holds `view` on. */
  readonly terminal = async (engineSession: string): Promise<boolean> => rankAtLeast(sessionRank(this.record({ lane: 'A', session: engineSession }), this.who.member, await this.owners()), 'view');

  /** The same by the artifact's id (a by-effect rule's read): an owner before any placement; unknown, held by nobody else. */
  async holdsArtifactId(artifactId: string, grade: SessionRank): Promise<boolean> {
    if ((await this.owners()).includes(this.who.member)) return true;
    const placed = await this.artifact(artifactId);
    if (placed.kind === 'refused') throw new Refused(placed.reason);
    return placed.kind === 'artifact' && (await this.holdsArtifact(placed, grade));
  }

  /** RW9 F1: the members who own the machine themselves: none of an org-owned one, whose administrators `owners` gives. */
  async memberOwners(): Promise<readonly string[]> {
    const owners = await machineOwners(this.org.head, this.ref, this.org.certificates, this.now);
    return owners === null || owners === 'org' ? [] : owners;
  }

  /** The machine's owners as members. */
  owners(): Promise<string[]> {
    return (this.#owners ??= machineOwnerMembers(this.org.head, this.org.certificates, this.ref, this.now));
  }

  /** P5 O12 M11: `launchedBy`, the spawner the target's placement read (`recordOf`'s bridge). */
  record(target: SessionTarget, launchedBy?: Spawner): SessionRecord | null {
    const record = recordOf(this.ctx.records, target, launchedBy);
    const key = `${target.lane}\n${target.session}`;
    const standing = standingOf(record);
    const first = this.#records.get(key);
    // Every reading stands for what was decided on it: a session read again (copyAsset's `from` after `to`) that reads
    // otherwise moved under the decision, whatever its record says by the end.
    if (first === undefined) this.#records.set(key, { target, launchedBy, standing });
    else if (first.standing !== standing) this.#readOtherwise = true;
    return record;
  }

  /** Whether a record read here now stands otherwise, or was read two ways (P5 O12 M11: the bridge's standing included). */
  recordsMoved(): boolean {
    if (this.#readOtherwise) return true;
    for (const { target, launchedBy, standing } of this.#records.values()) if (standingOf(recordOf(this.ctx.records, target, launchedBy)) !== standing) return true;
    return false;
  }

  pendingKind(appSessionId: string, requestId: string): Promise<string | null> {
    const key = `${appSessionId}\n${requestId}`;
    let read = this.#pending.get(key);
    if (read === undefined) {
      read = this.dispatch('engine-host', 'session.pendingRequest', { appSessionId, requestId }).then((response) => {
        // An engine host that can't answer now can't let an answer be graded; one that holds nothing for it, nobody.
        if (!response.ok) throw new Refused(response.error.code === 'host_unavailable' || response.error.code === 'timeout' ? 'unavailable' : 'grade');
        const event = isObject(response.value) ? response.value.event : null;
        return isObject(event) && typeof event.kind === 'string' ? event.kind : null;
      });
      this.#pending.set(key, read);
    }
    return read;
  }
}

export class Authorizer {
  readonly #assertions: Assertions;
  readonly #bounds: CheckoutBounds;
  readonly #setup: MachineSetup;

  constructor(private readonly ctx: AuthorizeContext) {
    this.#assertions = new Assertions(ctx.webauthn, () => ctx.webauthn.origin());
    this.#bounds = ctx.checkoutBounds ?? new CheckoutBounds();
    this.#setup = ctx.setup ?? new MachineSetup();
  }

  /**
   * The decision on one request from `who`, at `now` (epoch ms), taken against the state it read: again, once, when that
   * moved under its reads, and `unavailable` when it moved again.
   */
  async authorize(request: AuthorizeRequest, who: Who, now: number): Promise<Decision> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const org = this.ctx.org();
      const ref = this.ctx.ref();
      if (org === null || ref === null) return refuse('unavailable');
      const before = this.#stamp();
      const reads = new Reads(this.ctx, org, ref, new Date(now), who, dispatchAs(this.ctx.dispatch, who.client));
      let standing: Standing;
      try {
        if (request.kind === 'query') standing = decided(await this.#query(request, who, reads));
        else if (request.kind === 'stream' && !this.#readOpen(request.name)) standing = decided(await this.#stream(request, who));
        else if (request.kind === 'sub') standing = decided(await this.#sub(request.input, who, reads));
        else standing = await this.#command(request, who, org, ref, reads);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        standing = decided(refuse(error.reason));
      }
      // A retained share can look unchanged while the link or this conversation is being restated.
      // Check it here and again through stands() when the gate hands the write to machine.op.
      const current = request.kind === 'act' && (request.name === 'session.history.append' || request.name === 'mods.setSessionOverride') && standing.decision.ok ? standing.decision.target : undefined;
      const moved = () => reads.recordsMoved() || reads.artifactsMoved() || reads.ceilingMoved() || !sameStamp(before, this.#stamp())
        || (current !== undefined && (this.ctx.records.linked?.() !== true || this.ctx.records.knows?.(current.session) !== true));
      if (moved()) continue;
      // An act's admission says whether it stands still, for an executor that awaits before its ledger (actions.ts); so
      // does a stream's, for its opening's publication and its re-checks (streams.ts; P5 O7 M5b); P5 O8 M6a: and a call's,
      // whose reader its executor checks in the step a reader's request goes to the machine (calls.ts).
      const stands = (decision: Decision): Decision => (decision.ok && request.kind !== 'sub' && (request.kind !== 'query' || decision.artifact !== undefined) ? { ...decision, stands: () => !moved() } : decision);
      if (standing.presence === undefined) return stands(standing.decision);
      const decision = await standing.presence();
      return moved() ? refuse('unavailable') : stands(decision);
    }
    return refuse('unavailable');
  }

  /**
   * P5 O7 M6: `member`'s ranks on the machine's lane B sessions (the `each-session` rule's cut and the `attention` feed's),
   * with the machine's owners as the head at `now` gives them. Read again, once, when what it rests on moved meanwhile;
   * moved again, it is not `current`.
   */
  async ranks(member: string, now: number, history = false): Promise<SessionRanks> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const org = this.ctx.org();
      const ref = this.ctx.ref();
      const before = this.#stamp();
      const current = () => sameStamp(before, this.#stamp());
      const owners = org === null || ref === null ? [] : await machineOwnerMembers(org.head, org.certificates, ref, new Date(now));
      const own = org === null || ref === null ? null : await machineOwners(org.head, ref, org.certificates, new Date(now));
      const alone = history && org ? await this.ctx.alone?.(member, now) : undefined;
      const rights = await this.ctx.rights(member); // P5 O7 M5c: the owners' and the grants', each in the stamp
      if (!current()) continue;
      const records = this.ctx.records;
      return {
        current,
        holds: (placement, grade) => placement !== null && current() && rankAtLeast(sessionRank(recordOf(records, placement.target, 'launchedBy' in placement ? placement.launchedBy : undefined), member, owners), grade),
        // the question sheet's C7: a lane B member read under no app session skips the hand-off condition (members.ts' `peek`)
        placed: (placement) =>
          placement !== null && current() && (recordOf(records, placement.target, 'launchedBy' in placement ? placement.launchedBy : undefined) !== null || (placement.target.lane === 'B' && peekRecord(records, { ...placement.target, appSessionId: '' }) !== null)),
        // the question sheet's C6.3 (V2): ownership, read where `holds` reads
        owns: (placement) => placement !== null && current() && owns(recordOf(records, placement.target, 'launchedBy' in placement ? placement.launchedBy : undefined), member, owners),
        terminal: (session) => {
          const record = current() ? peekRecord(records, { lane: 'A', session }) : null;
          return record === null ? null : { launch: record.launch ?? null };
        },
        theirsAlone: name => current() && alone?.(name) === true,
        recorded: (session) => records.knows?.(session) === false || (peekRecord(records, { lane: 'A', session }) ?? peekRecord(records, { lane: 'B', session, appSessionId: '' })) !== null,
        ownsMachine: () => current() && owners.includes(member),
        ownsItself: () => current() && Array.isArray(own) && own.includes(member),
        holdsRight: (grade) => current() && rights.includes(grade),
      };
    }
    return { current: () => false, holds: () => false, placed: () => false, owns: () => false, ownsMachine: () => false, holdsRight: () => false };
  }

  /** What a decision rests on beyond the records it reads: the head, the certificates, the policy and the grant ledger. */
  #stamp(): readonly unknown[] {
    const org = this.ctx.org();
    const policy = this.ctx.policy();
    return [org?.head, org?.certificates, org?.tooOld, policy.read_only, policy.ceiling, this.ctx.stamp?.()];
  }

  get #offers(): Offers {
    return this.ctx.offers ?? OFFERS;
  }

  /** P5 O7 M5b: whether `name` is a stream row's, a read open's (decided by `#command`), not an act a stream opens under. */
  #readOpen(name: string): boolean {
    return Object.hasOwn(this.#offers.commands, name) && this.#offers.commands[name].kind === 'stream';
  }

  #gradeOf(name: string, row: OfferRow): GradeSpec | null | undefined {
    return row.grade === undefined ? (this.ctx.gradeOf ?? declaredGrade)(name) : row.grade;
  }

  async #command(request: AuthorizeRequest, who: Who, org: { head: OrgState; tooOld: boolean }, ref: string, reads: Reads): Promise<Standing> {
    const { kind, name, action } = request;
    // the question sheet's C6.1: what a sheet row's request had passed, once past the floor, carried by every later refusal
    let passed: PastFloor | null = null;
    const past = (reason: RefusalReason): Decision => (passed === null || reason === 'grade' ? refuse(reason) : { ok: false, reason, pastFloor: passed });
    const no = (reason: RefusalReason) => decided(past(reason));
    const noRank = (reason: RefusalReason) => decided(standless(past(reason)));
    // 1. Offered, as this kind of request, and an action about this machine from this device.
    const row = Object.hasOwn(this.#offers.commands, name) ? this.#offers.commands[name] : undefined;
    if (row === undefined) return no('not-offered');
    if (kind === 'act' && row.kind !== 'act') return no('not-offered');
    if (kind === 'call' && row.kind === 'act') return no('act-required');
    // P5 O7 M5b: a stream row admits its read open alone, never a call or an act of its name.
    if ((kind === 'stream') !== (row.kind === 'stream')) return no('not-offered');
    if (kind === 'act' && (action === undefined || action.action !== name || action.org !== org.head.org || action.machine !== ref || action.device !== who.device)) return no('malformed');
    // P5 O8 M6b: a row offered only while the machine's sminos can run it
    if (row.sminos !== undefined) {
      const advertised = this.ctx.sminos?.() ?? null;
      if (advertised === null) return no('unavailable');
      if (!advertised.includes(row.sminos)) return no('not-offered');
    }
    // An act's args as the gate read them (P5 O7 M5a: decoded from the bytes codec's form, for a device that sent it).
    const input = request.input;
    // P5 O7 M9: the setup rows, the machine's owners' alone, whatever right a grant gives.
    if (row.owners === true && !(await reads.owners()).includes(who.member)) return no('owners-only');
    if (row.owners === 'member' && !(await reads.memberOwners()).includes(who.member)) return no('owners-only'); // RW9 F1

    // A chat manager may edit its artifacts, but cannot learn even whether a Space exists.
    // General (spaceId: null) is a choice of Space too.
    if (isObject(input)) {
      const filter = (name === 'library.list' || name === 'artifacts.list') && isObject(input.filter) ? input.filter : null;
      const move = (name === 'artifacts.update' || name === 'artifacts.create') && input.spaceId !== undefined;
      if ((move || filter?.spaceId !== undefined) && !(await reads.memberOwners()).includes(who.member)) return no('owners-only');
    }

    // RW9 F6: a start in a certain folder is a member owner's, whatever right to spawn a grant gives
    const intoFolder = name === 'session.spawn' && typeof input === 'object' && input !== null && (input as { folder?: unknown }).folder !== undefined;
    if (intoFolder && !(await reads.memberOwners()).includes(who.member)) return no('owners-only');

    // 2. A grade, and an input its command takes.
    // RW10 G11: who began a sign-in on this channel ends it, with no more of the artifact than its status is read by
    const ownConsent = name === 'delivery.cancel' && who.client !== undefined && typeof (input as { runId?: unknown } | null)?.runId === 'string' && this.ctx.leases?.consents?.(who.client, (input as { runId: string }).runId) === true;
    const spec = ownConsent ? 'view' : this.#gradeOf(name, row);
    if (spec === undefined) return no('ungraded');
    const floor = spec === null || typeof spec === 'string' ? spec : spec.floor;
    if (floor !== null && isRoutingClass(floor)) return no('grade');
    if (row.grade === undefined || this.#registered(name) ? !this.#validInput(name, input) : row.accepts?.(input) === false) return no('malformed');
    // P5 O7 M8: a registry command's row may narrow the input it takes from another machine (`fs.unfollow` names an agent)
    if (this.#registered(name) && row.accepts?.(input) === false) return no('malformed');

    // Local clients predate the comparison. Remote edits always name the text they replace.
    if (name === 'spaces.setInstructions' && (!isObject(input) || input.expectedDigest === undefined)) return no('malformed');

    // 3. The class. C6.3 (V4): the phone names a body by a reference's hash alone, judged from the input before anything
    // of a session is placed or asked.
    const webCards = who.clientClass === 'web-cards';
    if (webCards && !(this.ctx.sheetCards === true ? WEB_CARDS_SHEET : WEB_CARDS).has(name)) return no('class');
    if (webCards && name === 'sheet.body' && !namesReference(input)) return no('class');
    // C6.3 (V1): on a sheet row the class's floor is ownership, and every answer short of it is `class`
    const ownFloor = webCards && row.target === 'sheet';

    // 4. The caller's standing at the floor, before anything of the session is read.
    // an artifact's row says one word whatever it names: one the member may not see is not told from none
    const noStanding = row.target === 'artifact' ? 'grade' : this.#noStanding();
    // An engine host act's engine session is checked against the live row where it runs (actions.ts's context check).
    // UX wave U9 (M1): a completion's act (a pane's answer) is placed by its record, with no status read (targets.ts)
    const placing = { ...reads.placing(!(kind === 'act' && row.executor === 'engine-host'), kind === 'act' && (DRAIN_REPLIES.has(name) || name === 'session.send.waited' || name === WAKING_SEND)), ...(TERMINAL_ROWS.has(name) ? { terminal: reads.terminal } : {}) };
    // P5 O7 M5a: a machine owner stands on every artifact, read before any link is placed; a listing by a session is
    // the session's, which they view as anyone does (the short cut admits artifacts, never a session).
    const shortCut = row.target === 'artifact' && (await reads.owners()).includes(who.member) ? artifactShortCut(name, input, action, reads.held()) : null;
    let resolved: Resolved = shortCut ?? (await resolveTarget(row.target, input, action, placing, request.session, name));
    // C6.3 (V1): to the class, a named `sheet.session` whose binding could not be read once the bindings were ready (the
    // spine says which, in that one request) is a session whose ownership could not be established (`refusedAs`), refused
    // as one placed nowhere is; any other failure is the machine's condition, `unavailable` to every class, as it is to a
    // native device whatever failed
    if (ownFloor && resolved.kind === 'refused' && resolved.named === true && refusedAs(who.clientClass, UNREAD) === 'class') resolved = { kind: 'unknown' };
    if (resolved.kind === 'refused') return no(resolved.reason);
    // The question sheet's C6.1 (N23): an id the sheet's resolver places nowhere is refused only after the inputs the
    // floor reads of a placed one (the machine's owners, which a certificate-enrolled machine authenticates), so a caller
    // below the floor cannot tell by time a private sheet from no sheet. C6.3 (V1): with the record a placed id's standing
    // reads (the lane A record the resolver read for it, as `#query` reads it), so the class's refusal costs the same reads.
    if (resolved.kind === 'unknown' && row.target === 'sheet') {
      reads.record({ lane: 'A', session: (input as { session: string }).session });
      await reads.owners();
    }
    // A missing record at startup is not a withdrawal: the asking Mac would delete what it kept.
    if (name === 'session.send.waited' && (resolved.kind !== 'session' || peekRecord(this.ctx.records, resolved.target) === null)) return no('unavailable');
    if (resolved.kind === 'unknown') return noRank(ownFloor ? 'class' : noStanding);
    const target = resolved.kind === 'session' ? resolved.target : undefined;
    const artifact = resolved.kind === 'artifact' ? resolved : undefined;
    const record = target === undefined ? null : reads.record(target, resolved.kind === 'session' ? resolved.launchedBy : undefined);
    // C6.3 (V1): the phone stands on a sheet by ownership alone, judged here, before the effect's grade and the policy
    if (ownFloor && !owns(record, who.member, await reads.owners())) return no('class');
    const atFloor = ownFloor ? null : await this.#stands(floor, target, record, who, reads, artifact, noStanding);
    if (atFloor !== null) return noRank(atFloor);
    if (row.target === 'sheet' && target !== undefined && floor !== null && isSessionRank(floor)) passed = { session: target.session, grade: floor, ...(ownFloor ? { own: true as const } : {}) };
    // UX wave U9 (M2): a fork's floor is a right on the machine, which ranks nothing of its source: `view` on that too
    if (FORKS.has(name) && !rankAtLeast(sessionRank(record, who.member, await reads.owners()), 'view')) return noRank(noStanding);
    // The override is the manager's to read as well as change. No call of the machine-wide registry is offered.
    if (name === 'mods.list' && !rankAtLeast(sessionRank(record, who.member, await reads.owners()), 'manage')) return noRank(noStanding);
    // A shell command also speaks in this session: its output goes to the model.
    if (name === 'session.bash' && !rankAtLeast(sessionRank(record, who.member, await reads.owners()), 'converse')) return noRank(noStanding);
    // Placed on its recorded engine session, but not runnable against it now: said only to a caller who stands on it.
    if (resolved.kind === 'session' && resolved.unavailable === true) return no('unavailable');
    if (name === 'session.history.append' && (target?.lane !== 'B' || (input as { conversation: string }).conversation !== target.session)) return no('no-target');
    // A checkout read's path, read only for a caller who views the session: in its checkout, or no target of it.
    const checkout = row.target !== 'checkout' || (target?.appSessionId !== undefined && (await withinCheckout(input, target.appSessionId, placing, this.#bounds, name)));
    if (checkout === false) return no('no-target');
    // P5 O7 M8: a task list's read, likewise: the session's own list, or no target of it.
    if (row.target === 'task-list') {
      const list = target === undefined ? 'no-target' : await ownTaskList(input, target, placing);
      if (list !== 'own') return no(list);
    }

    // 5. The grade its input's effect takes, and the standing at it.
    const grade = await this.#effectiveGrade(name, spec, input, reads);
    if (typeof grade === 'object' && grade !== null) return decided(grade);
    if (grade !== null && isRoutingClass(grade)) return no('grade');
    if (kind === 'call' && grade !== 'list' && grade !== 'view') return no('act-required');
    if (grade !== floor) {
      const atGrade = await this.#stands(grade, target, record, who, reads, artifact, noStanding);
      if (atGrade !== null) return noRank(atGrade);
    }
    if (passed !== null && grade !== null && isSessionRank(grade)) passed = { ...passed, grade };

    // 6. The machine's policy, on the effect. A spawn's args (any `spawn`-graded row on the machine) are read only for a
    // member who may spawn: the known checkouts are no one else's to probe. A registry command's args already hold to
    // its schema (step 2), so a field it lacks is `malformed` there, before the guard's `spec-field`.
    if (kind === 'act' && org.tooOld && name !== 'endpoint.state') return no('state-too-old');
    const policy = this.ctx.policy();
    if (grade !== null && grade !== 'list' && grade !== 'view' && policy.read_only) return no('read-only');
    const owners = await reads.owners();
    if (grade === 'spawn' && row.target === 'machine') {
      // P5 O7 M9: a trust card's answer is a current owner's alone to give; 2026-11-06: so is a chat in the home
      const ownerSpawn = name === 'session.spawn' && owners.includes(who.member);
      const refusal = spawnRefusal(input as Readonly<Record<string, unknown>>, policy, () => reads.settingsMode(), this.ctx.checkouts, ownerSpawn, name === 'session.spawn');
      if (refusal !== null) return no(refusal);
    }
    // The owner's observation set 4 (2026-11-27): every launch admits Bypass permissions later (engine-host/launch.ts), so
    // a switch to it from another machine is held to the ceiling a spawn is held to; the engine no longer refuses it
    if (name === 'session.setPermissionMode' && (input as { mode?: unknown }).mode === 'bypassPermissions' && aboveCeiling('bypassPermissions', policy, () => reads.settingsMode())) return no('ceiling');
    let setup: SetupTarget | undefined;
    const linkedDir = isSpaceWrite(name) ? (input as { linkedDir?: string | null }).linkedDir : undefined;
    if (SETUP_DIRECTORY_COMMANDS.has(name) || linkedDir != null) {
      const checked = await this.#setup.check(who.member, name, linkedDir == null ? input : { directory: linkedDir });
      if (!checked.ok) return no(checked.reason);
      setup = { directory: checked.directory, opened: this.#setup.openedBy(who.member) };
    }

    // RW9 F1: who asks for a folder, as the machine's services judge the folder by it
    let folder: FolderAsker | undefined;
    if ((row.owners === 'member' && (row.executor === 'endpoint' || name.startsWith('folder.') || name === 'pty.spawnIn')) || intoFolder) {
      folder = (await this.ctx.folderAsker?.(who.member)) ?? undefined;
      if (folder === undefined) return no('unavailable');
    }

    // 7. A web-cards answer on its member's own session, taking or refusing only what is pending. C6.3: a sheet row's
    // ownership stood at step 4, and its lines are the machine side's to bind (Y4): nothing more here.
    if (webCards && name !== 'endpoint.listings' && !ownFloor) {
      if (!owns(record, who.member, owners)) return no('class');
      if (!(await this.#asPending(name, input as Readonly<Record<string, unknown>>, reads))) return no('class');
    }

    // 8. Presence, once the decision is known to stand. A read open (P5 O7 M5b) asks no step-up: its device is the head's.
    const placed: Decision = artifact !== undefined ? { ok: true, artifact: { artifactId: artifact.artifactId } } : target === undefined ? { ok: true } : { ok: true, target };
    // P5 O8 M6a: whose reading its `machine` requests read and write, by the owners this decision read (readers.ts)
    const opened = ROW_FOLDER_ACTS.has(name) ? { opened: this.#setup.openedBy(who.member) } : {};
    const granted: Decision = { ...placed, ...(setup === undefined ? {} : { setup }), ...(folder === undefined ? {} : { folder }), ...opened, ...(checkout === 'missing' ? { missing: true as const } : {}), reader: readerOf(who.member, owners) };
    if (kind !== 'act' && kind !== 'stream') return decided(granted);
    const device = deviceOf(org.head, who.member, who.device);
    if (device === undefined) return no('removed');
    if (kind === 'stream') return decided(granted);
    if (webCards) {
      const passkey = device.passkey;
      if (passkey === undefined) return no('step-up');
      return { decision: granted, presence: async () => ((await this.#assertions.check(action!, passkey)) ? granted : past('step-up')) };
    }
    if (!stepUpRequired({ name, grade, ownsSession: owns(record, who.member, owners), ownsMachine: owners.includes(who.member) })) return decided(granted);
    return { decision: granted, presence: async () => ((await verifyDeviceStepUp(action!, device, org.head)) ? granted : past('step-up')) };
  }

  /**
   * Whether the member holds `grade` on the target (a session rank; P5 O7 M5a: on the artifact, when the rule placed one)
   * or the machine (a right); null when they do.
   */
  async #stands(grade: Grade | null, target: SessionTarget | undefined, record: SessionRecord | null, who: Who, reads: Reads, artifact: PlacedArtifact | undefined, noStanding: RefusalReason): Promise<RefusalReason | null> {
    if (grade === null) return null;
    if (isSessionRank(grade)) {
      if (artifact !== undefined) return (await reads.holdsArtifact(artifact, grade)) ? null : 'grade';
      if (target === undefined) return grade === 'list' ? null : 'no-target';
      return rankAtLeast(sessionRank(record, who.member, await reads.owners()), grade) ? null : noStanding;
    }
    if (isMachineGrade(grade)) return (await this.ctx.rights(who.member)).includes(grade) ? null : 'grade';
    return 'grade';
  }

  /**
   * Why a member without the standing on a session is refused: `grade`, final to whoever asked. RW8: while nobody's can be
   * told yet (`settling`) it is `unavailable`, for which the gate holds a read (gate.ts); of every session alike, one never
   * heard of too.
   */
  #noStanding(): RefusalReason {
    return this.ctx.records.settling?.() === true ? 'unavailable' : 'grade';
  }

  /** The input holds to its registry command's schema; JSON's `null` stands for no input. */
  #validInput(name: string, input: unknown): boolean {
    return holdsToSchema(name, input, this.ctx.registry);
  }

  /** Whether `name` is a registry command (whose input step 2 holds to its schema, whatever grade its row carries). */
  #registered(name: string): boolean {
    return Object.hasOwn((this.ctx.registry ?? REGISTRY).commands, name);
  }

  /** The grade the input's effect takes (null: the action's signatures are its authority), or a refusal. */
  async #effectiveGrade(name: string, spec: GradeSpec | null, input: unknown, reads: Reads): Promise<Grade | null | Decision> {
    if (spec === null || typeof spec === 'string') return spec;
    const rule = Object.hasOwn(BY_EFFECT, name) ? BY_EFFECT[name] : NO_RULE;
    if (rule === NO_RULE) return refuse('no-rule');
    if (!isObject(input)) return refuse('malformed');
    const grade = await rule(input, reads);
    if (grade === NO_RULE) return refuse('no-rule');
    if (typeof grade === 'object') return refuse(grade.refused); // P5 O7 M5a: what the effect reads isn't the member's
    return isSessionRank(grade) && isSessionRank(spec.floor) ? higher(grade, spec.floor) : grade;
  }

  /**
   * A web-cards answer that only takes or refuses what is pending (RL §5.10): a question's answer, a permission allowed
   * once or denied, or a native question declined with the plain deny the terminal's Escape writes (the broker reads it
   * as the question skipped, `isQuestionSkip`; the async ask, `maws.ask.opened`, is answered, never declined), with no
   * changed input, no lasting rule, no stop and no words of its own; lane A's `decide` likewise.
   */
  async #asPending(name: string, input: Readonly<Record<string, unknown>>, reads: Reads): Promise<boolean> {
    if (name === 'sminos.answer') return true;
    if (name === 'sminos.decide') return input.scope === undefined && input.message === undefined;
    const answer = input.answer as Readonly<Record<string, unknown>>;
    const pending = await reads.pendingKind(input.appSessionId as string, input.requestId as string);
    if (answer.kind === 'question') return pending === null || QUESTION_REQUESTS.has(pending);
    if (answer.kind !== 'permission') return false;
    if (answer.updatedInput !== undefined || answer.message !== undefined) return false;
    if (pending === 'question.requested') return answer.decision === 'deny';
    if (pending !== null && pending !== 'permission.requested') return false;
    return answer.decision === 'deny' || (answer.decision === 'allow' && answer.scope === 'once');
  }

  /**
   * A subscription: `view` on its session (`full`), or ownership (`cards`); a web-cards device the cards of its own. A
   * feed the offer table lists (P5 O7 M4): a session's `checkout` feed, `view` on that lane B session, never a web-cards
   * device's; the machine's `attention` feed (M6), `list` on the machine, which every member holds, never a web-cards
   * device's either (its class reads listings and answers, step 3). What that feed carries is cut per session as it goes.
   */
  async #sub(input: unknown, who: Who, reads: Reads): Promise<Decision> {
    const message = input as SubMessage;
    // The machine's own feeds (M6's `attention`, M5a's `artifacts`, M7b's `channel` of any project: channel-view.ts'
    // reach): `list`, cut by what they carry as it goes.
    if (isMachineFeedSub(message)) {
      if (!this.#offers.feeds.includes(message.feed)) return refuse('not-offered');
      if (who.clientClass === 'web-cards') return refuse('class');
      if (message.feed === 'folder' && !(await reads.memberOwners()).includes(who.member)) return refuse('owners-only'); // RW9 F1
      return { ok: true };
    }
    const feed = message.feed;
    if (feed === undefined ? !this.#offers.subscriptions.includes(message.session.lane) : !this.#offers.feeds.includes(feed)) return refuse('not-offered');
    if (feed !== undefined && message.session.lane !== 'B') return refuse('no-target');
    const cards = message.view === 'cards';
    const webCards = who.clientClass === 'web-cards';
    if (webCards && !cards) return refuse('class');
    const resolved: Resolved = await resolveSubscription(message.session, { dispatch: reads.dispatch, log: (line) => this.ctx.log(line), ...(feed === 'checkout' ? { terminal: reads.terminal } : {}) });
    if (resolved.kind === 'refused') return refuse(resolved.reason);
    if (resolved.kind !== 'session') return standless(refuse(webCards ? 'grade' : this.#noStanding()));
    const record = reads.record(resolved.target, resolved.launchedBy);
    const owners = await reads.owners();
    const allowed = cards ? owns(record, who.member, owners) : rankAtLeast(sessionRank(record, who.member, owners), 'view');
    if (!allowed) return standless(refuse(webCards ? 'class' : this.#noStanding()));
    if (resolved.unavailable === true) return refuse('unavailable');
    return { ok: true, target: resolved.target };
  }

  /**
   * A stream (P5 O7 M3, §N): the act it opens under, as that act's ledger stored it, is this channel's own (its member and
   * device), and its machine grade (`shell`) is still the member's, the device still the head's and the machine not
   * read-only. The act's step-up and the rest of its decision stood when it ran: this is the query path's check, asked
   * again at every refresh of the member's rights, and a stream it no longer grants ends.
   */
  async #stream(request: AuthorizeRequest, who: Who): Promise<Decision> {
    const binding = request.input as StreamBinding;
    if (who.clientClass === 'web-cards') return refuse('class');
    if (binding.member !== who.member || binding.device !== who.device) return refuse('grade');
    const row = Object.hasOwn(this.#offers.commands, request.name) ? this.#offers.commands[request.name] : undefined;
    if (row === undefined || row.kind !== 'act') return refuse('not-offered');
    const spec = this.#gradeOf(request.name, row);
    if (typeof spec !== 'string' || !isMachineGrade(spec)) return refuse('grade');
    const org = this.ctx.org();
    if (org === null) return refuse('unavailable');
    if (deviceOf(org.head, who.member, who.device) === undefined) return refuse('removed');
    if (!(await this.ctx.rights(who.member)).includes(spec)) return refuse('grade');
    if (this.ctx.policy().read_only) return refuse('read-only');
    return { ok: true };
  }

  /** A query, against the binding its executing side stored: the same member, still holding `view` (or the right) on it. */
  async #query(request: AuthorizeRequest, who: Who, reads: Reads): Promise<Decision> {
    const binding = request.input as QueryBinding;
    // C6.3 (V5): the phone's query of a sheet act reads the same, in the same order, whatever it names (another member's
    // operation, an id placed nowhere now, a session it no longer owns): the placement's record (an id placed nowhere, the
    // lane A record the resolver read for it), then the machine's owners; `class` for anything but its member's own on a
    // session it owns.
    if (who.clientClass === 'web-cards' && binding.sheet !== undefined) {
      const record = reads.record(binding.target ?? { lane: 'A', session: binding.sheet }, binding.launchedBy);
      const owned = owns(record, who.member, await reads.owners());
      const queryable = this.ctx.sheetCards === true ? QUERYABLE_BY_WEB_CARDS_SHEET : QUERYABLE_BY_WEB_CARDS;
      return binding.target !== null && binding.member === who.member && queryable.has(request.name) && owned ? { ok: true, target: binding.target } : refuse('class');
    }
    if (binding.member !== who.member) return refuse('grade');
    const destructive = request.name === 'session.delete' || request.name === 'session.worktree.remove';
    if (destructive && !(await reads.owners()).includes(who.member)) return refuse('owners-only');
    if ((request.name === MACHINE_CUSTOMIZE_ACT || isSpaceWrite(request.name)) && !(await reads.memberOwners()).includes(who.member)) return refuse('owners-only'); // RW10 G11: what came of it tells what is set up here
    // P5 O7 M5a: an artifact act's stored target, placed again through the rule: `view` on it still (the orphan form, the
    // machine's owners alone). A web-cards device acts on no artifact.
    if (binding.artifact !== undefined) {
      if (who.clientClass === 'web-cards') return refuse('class');
      const { artifactId } = binding.artifact;
      const holds = artifactId === null ? (await reads.owners()).includes(who.member) : await reads.holdsArtifactId(artifactId, 'view');
      return holds ? { ok: true, artifact: binding.artifact } : refuse('grade');
    }
    // Like admission, a waited query needs the actual ownership record, not a provisional spawner.
    const waited = request.name === 'session.send.waited';
    const record = binding.target === null ? null : reads.record(binding.target, waited ? undefined : binding.launchedBy);
    // A web-cards device hears only what its class may do: an answer or approval on a session its member owns.
    const queryable = this.ctx.sheetCards === true ? QUERYABLE_BY_WEB_CARDS_SHEET : QUERYABLE_BY_WEB_CARDS;
    if (who.clientClass === 'web-cards' && !(queryable.has(request.name) && owns(record, who.member, await reads.owners()))) return refuse('class');
    if (waited && record === null) return refuse('unavailable');
    if (binding.target !== null) {
      const rank = sessionRank(record, who.member, await reads.owners());
      if (destructive && !owns(record, who.member, await reads.owners())) return refuse('grade');
      if (waited && this.ctx.records.linked?.() === false) return refuse('unavailable');
      return rankAtLeast(rank, request.name === 'mods.setSessionOverride' ? 'manage' : 'view') ? { ok: true, target: binding.target } : refuse(this.#noStanding());
    }
    // The machine's own target: a spawn's (or another machine-graded operation's) right, still held.
    const row = Object.hasOwn(this.#offers.commands, request.name) ? this.#offers.commands[request.name] : undefined;
    const spec = row === undefined ? undefined : this.#gradeOf(request.name, row);
    if (row !== undefined && spec === undefined) return refuse('grade');
    if (typeof spec === 'string' && isMachineGrade(spec) && !(await this.ctx.rights(who.member)).includes(spec)) return refuse('grade');
    return { ok: true };
  }
}

/**
 * Whether `input` holds to the registry command `name`'s schema (JSON's `null` standing for no input): step 2's check, and
 * `calls.ts`' for a row that carries its own grade (P5 O7 M6's `each-session` rows), which step 2 skips.
 */
export function holdsToSchema(name: string, input: unknown, registry: WireRegistry = REGISTRY): boolean {
  const commands: WireRegistry['commands'] = registry.commands;
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (command === undefined) return false;
  return command.input.safeParse(input).success || (input === null && command.input.safeParse(undefined).success);
}

function sameStamp(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}
