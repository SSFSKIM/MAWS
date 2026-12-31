// The endpoint module (O10; Interfaces §F): the one object `mawsd` starts, asks for its status and hands its
// `mawsd endpoint` commands. M2 holds its state, its enrollment, its org state and its policy; M3 the hub link (RL1) with
// the machine's listings, endpoint record and notifications; M4 the devices' channels (RL2) over the hub's multiplex and
// the direct listener; M5–M8 add authorization, RL10, actions and subscriptions beside them, each fed by the org state's
// adoptions.
//
// The hub link runs while the machine is `org-listed` (the hub refuses RL1 to a machine the head doesn't list): from
// start when it already is, else from the sync that lists it. Its welcome and each `state` notice read the org state at
// once, besides the 10-minute sync. A verdict that stops it (`re-enroll`, `revoked`, `replaced`) is `status().refusing`
// until an enrollment writes new credentials.
//
// Channels are served while the machine speaks for its ref (M4): its standing, derived from the head, the certificate
// set and the key on disk (`speaksFor`), judged at start, at each adoption, at each new certificate set, at each new key
// and after each sync; the `org-listed` marker follows it (for `status()`, the CLI and the hub link). Relayed channels
// come as the hub opens them, direct ones on the tailnet listener, which a `unit` daemon binds, and a `private` one only
// under `MAWS_ENDPOINT_DIRECT=1`. The listener's addresses go into the endpoint record. `stop()` closes every channel
// (`restart`) before the hub link.
//
// Every request a channel carries is decided by the authorizer (M5) before its executor sees it (`gate`), from the offer
// table, O1's grades, the session's record and the known checkouts (two sources RL10 fills), the machine's grants and
// policy, and the device's class.
//
// RL10 (M6), the sminos daemon's local socket, is served while the machine speaks for its ref and is `org-listed`, and
// not once the hub link stops for good with `re-enroll` or `revoked`: `rl10.json` and the socket exist only then.
//
// Actions (M7) are checked for freshness and replay before the gate authorizes them, then handed to the side that runs
// them, each keeping its ledger: the engine host (lane B), sminos (lane A, over RL10) or the endpoint itself
// (`endpoint.grant`, `endpoint.state`, under `<stateDir>/ops.jsonl`). A query routes to the executor it names and is
// answered against the binding the executor stored.
//
// Subscriptions and reads (M8): a `sub` is registered at once and authorized by the gate, then streamed by its lane's
// plane (lane A from sminos's session plane over RL10, lane B from the engine host's events and journal); each is
// authorized again at every record change and every new head. A `call` the gate lets through is read by calls.ts. A
// device's lane B subscriptions are interest (OX5). P5 O7 M4: a `sub` may name a session's `checkout` feed, streamed by
// the feeds' plane from the spine's events, within the same checkout bounds the `checkout` target rule reads. P5 O7 M6:
// or the machine's `attention` feed, cut to the sessions the member views as its rights stand (`Authorizer.ranks`, read
// again at every record change and new head), as `attention.list` and `session.search` are cut when called.
//
// P5 O7 M5a: the `artifact` target rule's placements are kept per channel (`artifactRanks`, artifacts.ts), read by the
// decisions, `library.list`'s cut and the machine's `artifacts` feed, and dropped by everything that can change what they
// say or what is decided on them: a record change naming a linked session (the record source's listener here runs before
// the subscriptions' re-check), the spine's `session.changed` of one and an artifact's relink, create or delete (before the
// feeds hear the event), a `caps` refresh and a new head. Every drop rechecks the `artifacts` feeds' queued output at once
// (ArtifactRanks' `onDropped`).
//
// P5 O7 M3: a device's streams (streams.ts) open under its acts: a terminal's bytes, read from the pty host's ring and its
// `onFrame` output, and a forwarded port's connections, each naming a forward the endpoint keeps per device for the resume
// window (forwards.ts). Both are authorized again at every refresh of the members' rights. P5 O7 M5b: or under a stream
// row (the read open: an artifact page's request through the machine's artifact endpoint), authorized again also at every
// record change and at every change the artifact cache drops a placement for (a relink, a linked session's new placement),
// the cache dropping it first.
//
// `notify`'s counts come from sminos's pending sets for lane A and from the engine host for lane B (lane-b-pending.ts):
// every session's broker items as the engine host publishes them, subscribed or not, and the whole set read again at
// each engine-host link `mawsd` reports.
//
// The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, M9; registry.ts): the machine's own
// projects record, signed from the index's declared rows (`projectsSource`, `mawsd`'s) after each change and sent at each
// welcome; the other machines' records, verified and kept; the org frame's hub projects, `complete` and `locations` for
// sminos; and the seam the machine's services ask (`registry`), whose statements are possible once the enrolled
// machine's sminos reads locations.
//
// The question sheet's C6.4 (docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md R6, §S4): where `mawsd` gives
// it a sink (`sheetReach`) and it serves the phone's rows, the endpoint keeps the cards registration, the file by which a
// terminal session under SSH learns that the phone can reach it (sheet-reach.ts): alive exactly while it is started and
// not stopped, `org-listed`, an `h2` it signs now lists `rl2.sheet-cards`, its hub link is welcomed and its web origin is
// known, naming the machine's cards address and the projects its hub link relays. It is judged every 10 s and at once at
// each moment those move: the hub's welcome and the link's end, a key change, a change of the standing, unenrolment,
// `stop()`, a project sminos opens on the log plane and the end of sminos's connection.
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { MACHINE_DEPARTURE_PATH } from 'desk-hub/protocol';
import { importSigningKey, isListingGone, machineOwners, NO_CERTIFICATES, RL1_CAPABILITIES, stateHash, type MachineIdentity, type OrgState, type Right, type Rl1Refusal, type SignedOrgState, type SigningKey, type StoreAskFrame } from 'org-protocol';
import type { AppSessionId } from '@shared/graph/ids';
import { FIRST_ANSWER_CAPABILITY } from '@shared/graph/light-event';
import type { Home } from '@shared/machine/home-folders';
import type { MachineRef } from '@shared/machine/ref';
import type { ProjectsSource, RegistryRead } from '@shared/machine/registry';
import { ArtifactRanks } from './artifacts';
import { Authorizer, type AuthorizeContext } from './authorize';
import { Calls } from './calls';
import { ClientPorts } from './client-port';
import { AssetHolds } from './asset-holds';
import { Leases } from './leases';
import { ENDPOINT_CAPABILITIES } from './capabilities';
import { Channels, type RemoteChannel } from './channels';
import { ChannelCursors } from './channel-cursors';
import { DirectListener, type DirectListenerOptions } from './direct-listener';
import { Actions, closedLedgerOf, ledgerAnswered } from './actions';
import { runCli } from './cli';
import { EndpointActions, type EffectResult } from './endpoint-actions';
import { Forwards } from './forwards';
import { HeldAttempt } from './attempt';
import { current, delegationLapsed, speaksFor, syncAndPromote, type EnrollContext, type EnrollmentState } from './enroll';
import { Freshness } from './freshness';
import { Gate } from './gate';
import { acceptGrant, dropRevokedGrants, endGrantsOfRemoved, grantsAnswer, machineOwnerMembers, machineRights, type GrantsRead, type GrantsReader, type GrantsResult } from './grants';
import { hubRequest, type HubDeps } from './hub-http';
import { HubLink } from './hub-link';
import { Interest } from './interest';
import { LaneBPending } from './lane-b-pending';
import { LEDGER_NAMES, LedgerNames } from './ledger-names';
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { MACHINE_SETTINGS_CAPABILITY } from '@shared/customized/act-settings';
import { MACHINE_CUSTOMIZE_FILES_CAPABILITY } from '@shared/customized/act-files';
import { MACHINE_CUSTOMIZED_CAPABILITY } from '@shared/customized/contract';
import { Customizer } from './customize';
import { FATES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { LocalDoor, type DoorCallAnswer } from './local-door';
import { OFFERS, withoutSheet } from './offers';
import { SheetCards } from './sheet-cards';
import { SheetCount, type SheetWaitingSource } from './sheet-count';
import { SheetReachBeat, type SheetReachSink } from './sheet-reach';
import type { HostedPage } from '../mawsd/sheet-page/hosted';
import { EndpointRecords, Listings, RecordRetries, type RecordsContext } from './listings';
import { Notifier } from './notify';
import { EndpointOrg, type OrgChange } from './org-sync';
import { PlaneA } from './plane-a';
import { PlaneB } from './plane-b';
import { MachineRestart } from './machine-restart';
import { isListed } from './rl10/members';
import { MachineSaysFeeds } from './machine-says';
import { PlaneFeeds, type OwnersRead } from './plane-feeds';
import { Statements } from './earlier';
import { theirsAlone } from './whose-session';
import { ENGINE_CUSTOMIZE_CAPABILITY, ENGINE_CUSTOMIZE_CONNECTORS_CAPABILITY, ENGINE_CUSTOMIZE_FILES_CAPABILITY, ENGINE_SPACES_CAPABILITY, ENGINE_CUSTOMIZE_SETTINGS_CAPABILITY, ENGINE_PINNED_SIGN_IN_CAPABILITY, ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY, ENGINE_DELETE_CAPABILITY, ENGINE_FIRST_ANSWER_CAPABILITY, ENGINE_LOOK_CAPABILITY, ENGINE_RESULTS_CAPABILITY, ENGINE_PLACES_ENDED_CAPABILITY, ENGINE_PLACES_FIND_CAPABILITY, ENGINE_PLACES_CAPABILITY, ENGINE_WAITED_SENDS_CAPABILITY } from '@shared/host/socket-protocol';
import type { FolderAsker } from '@shared/ipc/schema/folder'; // RW9 F1
import { Enrollments, standingOf, type StandingContext } from './standing';
import { aboveCeiling, allowsPeerRpc, EndpointPolicy, MachineSetup, settingsDefaultMode } from './policy';
import { PeerRpc } from './peer-rpc';
import { completeProvisioning, provisionInto, type DelegatedInput } from './provision';
import { retireInto, type Retired } from './retire';
import { owns } from './grades';
import { Queries } from './queries';
import { placeListings, policies, unsupported, type HeldSession } from './record-policy';
import { Registry } from './registry';
import { Rl10 } from './rl10/link';
import type { RelayContext } from './rl10/log-relay';
import type { EndpointModule, EndpointServices } from './services';
import { SessionSafe } from './session-safe';
import { anyCheckout, type CheckoutSource, type RecordSource, type SessionTarget } from './sources';
import { EndpointState, type SheetCountedFile } from './state/store';
import type { PressCheckContext } from './press-check';
import { decidePress } from './rl10/press';
import { answeredIn, StoreEngine, syncedIn } from './store/engine';
import type { StoreKind } from './store/kind';
import { keptIn } from './fleet/kept';
import { fleetKinds } from './fleet/kinds';
import { FleetReader } from './fleet/reader';
import type { ClosedQuestionSource } from '@shared/sheet/closed-store';
import { ClosedQuestionKind } from './question/closed-kind';
import { QuestionKind, type QuestionRecords } from './question/kind';
import { InboxKind } from './inbox/kind';
import { MessageKind } from './message/kind';
import type { HostMessage } from './message/journal';
import type { InboxSource } from '@shared/inbox-store/source';
import type { WordsDoor } from '@shared/message-store/reply';
import type { QuestionSource } from '@shared/sheet/store-source';
import type { FleetSource } from '@shared/fleet/source';
import type { TaskStoreOptions } from '@shared/task-store/source';
import { taskKind, type TaskKind } from './tasks/kind';
import type { FleetTiming } from '@shared/fleet/timing';
import { STORE_TIMING, type StoreTiming } from './store/timing';
import { Streams } from './streams';
import { Subscriptions } from './subscriptions';
import { CheckoutBounds, NO_SHEET_BINDINGS, placeRecord, type RecordPlacement, type SheetBindingSource } from './targets';
import { endpointStatus, NO_LINKS, type EndpointLinks, type EndpointStatus } from './status';
import { directPort, type InterfaceTable } from './tailnet';

/**
 * `build` is `mawsd`'s build id, as RL1's hello and RL2's h2 name it (M10 passes it); `now` is the module's clock;
 * `fetch` and `sleep` are the suites' seams for faults and fast retries; `env` is where `MAWS_ENDPOINT_DIRECT` and
 * `MAWS_ENDPOINT_PORT` are read (the process's); `pingMs` and `direct` are the suites' seams for channel liveness and
 * the listener (its interface table, how it listens, its limits). `authorization` holds the sources authorization reads
 * (RL10's members and presences unless a suite gives others) and the machine's `defaultMode` (read from the user's
 * settings), and the suites' seams for another offer table, grade declaration or registry, and (P5 O7 M9) the home and the
 * platform the setup policy reads (this process's unless a suite gives a fake home).
 */
export type EndpointOptions = {
  build?: string;
  now?(): number;
  fetch?: typeof fetch;
  sleep?(ms: number): Promise<void>;
  env?: Record<string, string | undefined>;
  pingMs?: readonly [number, number];
  direct?: { interfaces?(): InterfaceTable } & Pick<DirectListenerOptions, 'listen' | 'limits' | 'rescanMs'>;
  // `home` (2026-11-06): the machine's home as the home-root rule reads it (src/shared/machine/machine-home.ts; a suite's fake one)
  authorization?: { records?: RecordSource; checkouts?: CheckoutSource; settingsMode?(): string; setup?: Home; home?: string } & Pick<AuthorizeContext, 'offers' | 'gradeOf' | 'registry'>;
  /** MAWS's own projects as checkouts (P5 O3-D M4, `mawsd` injects them), known beside RL10's; `authorization.checkouts` replaces both. */
  projects?: CheckoutSource;
  /** The suites' seams for subscriptions: the resume window, lane A's ring and the unsent stream's bound. */
  subscriptions?: { resumeMs?: number; ringBytes?: number; backlogBytes?: number; recheckRetryMs?: readonly number[]; transmitDeadlineMs?: number; summariesPaceMs?: { now: number; steps: number } };
  /** P5 O7 M5c review 1: the suites' seam for a remote acquisition's bound (acquire.ts' ACQUIRE_WITHIN_MS). */
  acquireWithinMs?: number;
  /** P5 O18 M2: the suites' seam for the log plane's uplink (uplink.ts' cap, reserve and ask wait). */
  uplink?: RelayContext['uplink'];
  /** The project registry: what the endpoint reads of the index (`mawsd` injects it); none, no record is signed. */
  projectsSource?: ProjectsSource;
  /**
   * The question sheet's C6.1 (§P4): the index's bindings of engine sessions, read synchronously in a hand-over's step
   * (`mawsd` injects them: sheet-seam.ts). None, every sheet request is `unavailable`.
   */
  sheetBindings?: SheetBindingSource;
  /**
   * The question sheet's C6.3 (§Q5): what the sheet service holds, read synchronously, and the watch outside the spine
   * (`mawsd` injects them: sheet-seam.ts). None, no sheet is counted.
   */
  sheets?: SheetWaitingSource;
  /**
   * The question sheet's C6.4 (R6, §S4): where the cards registration goes (`mawsd` injects it: src/mawsd/sheet-reach.ts).
   * None, nothing is written.
   */
  sheetReach?: SheetReachSink;
  /** The suites' seam for the cards registration's beat (sheet-reach.ts' SHEET_REACH_BEAT_MS). */
  sheetReachBeatMs?: number;
  /**
   * The hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md): the kinds this machine keeps on the
   * hub (`mawsd` injects them: store-seam.ts), and the suites' seam for its clocks. None, or no kind, and the store's
   * engine does not exist: the hello lists what it listed before, and no store frame or call is made.
   */
  store?: { kinds: readonly StoreKind[]; timing?: Partial<StoreTiming> };
  /**
   * Fleet View's `session` and `channel` kinds (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F2):
   * `mawsd` gives the source only where `MAWS_FLEET_STORE` asks for them (fleet-seam.ts). Given, both kinds are built and
   * join `store`'s; `on` false, both say they are off. None, and neither exists.
   */
  fleet?: FleetOptions;
  /**
   * The hosted store's `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2, QS3): `mawsd`
   * gives the source (question-seam.ts). Given, the kind is built and joins the others; `on` false
   * (`MAWS_QUESTION_STORE=0`), it says it is off. None, and it does not exist, and no `notify` carries a cause.
   */
  question?: QuestionOptions;
  /**
   * The board's `task` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T1, T2): `mawsd` gives the source
   * (task-store-seam.ts). Given, the kind is built and joins `store`'s and Fleet View's; `on` false (`MAWS_STORE_TASKS=0`),
   * it says it is off. None, and it does not exist.
   */
  tasks?: TaskStoreOptions;
  /**
   * The hosted store's `message` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS2): `mawsd` gives
   * it only where `MAWS_MESSAGE_STORE` asks for it, or asked for it here once (message-seam.ts). Given, the kind is built,
   * RL10 hands it each `host` message, and it joins the others; `on` false, it says it is off and empties its journal.
   * None, and it does not exist, no journal is kept, and no `notify` carries `cause: 'message'`.
   */
  message?: MessageOptions;
  /**
   * The hosted store's `inbox` kind (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): `mawsd` gives it
   * (inbox-seam.ts). `on` false (`MAWS_INBOX_STORE=0`), it says it is off.
   */
  inbox?: InboxOptions;
};

/** Fleet View's kinds as `mawsd` gives them: the machine's source, and whether they are on (F2's `1`) or off (`0`). */
export type FleetOptions = { source: FleetSource; on: boolean; timing?: Partial<FleetTiming> };
/** The `question` kind as `mawsd` gives it: the machine's sheets, and whether it is on (QS2's `1`) or off (`0`); with `closed`,
 *  the questions that closed on them, a kind of their own under the same switch. */
export type QuestionOptions = { source: QuestionSource; on: boolean; closed?: ClosedQuestionSource };
/** The `message` kind as `mawsd` gives it: whether it is on (MS2's `1`) or off (`0`), and the words door a reply reaches (MS12). */
export type MessageOptions = { on: boolean; door: WordsDoor };
/** The `inbox` kind as `mawsd` gives it: whether it is on, the machine's Messages page, and the words door a reply reaches. */
export type InboxOptions = { on: boolean; source: InboxSource; door: WordsDoor };

/** A read of the hub's org state: whether it listed the machine, and whether it caught up with the hub's head (org-sync.ts). */
type SyncRead = Awaited<ReturnType<typeof syncAndPromote>>;

/** The whole handshake of a direct connection is this long at most (M4). */
export const DIRECT_HANDSHAKE_MS = 10_000;

/** The org state is read again this often, besides at RL1's welcome and each `state` notice (M3). */
export const SYNC_EVERY_MS = 10 * 60_000;

/**
 * P5 O8 M6b (the desk track's review 632, P1): how many times `record.policy` through the local door reads the machine's
 * owners again when the head or certificates moved under the read, before it answers `unavailable`.
 */
const LOCAL_POLICY_READS = 3;

export class Endpoint implements EndpointModule {
  readonly deps: HubDeps;
  readonly policy = new EndpointPolicy(() => this.#state);
  readonly links: EndpointLinks = structuredClone(NO_LINKS);
  /** RL1 (M3): the log plane's projects, the channel multiplex (M4) and the records below go through it. */
  readonly hub: HubLink;
  /** The listings of the sessions sminos reports (M6 feeds them). */
  readonly listings: Listings;
  /** The machine's endpoint record; M4's listener sets its addresses. */
  readonly endpointRecords: EndpointRecords;
  /** `notify` from the pending sets and the to-human messages (M6 feeds them). */
  readonly notifier: Notifier;
  /** Lane B's pending counts for the notifier, from the engine host's broker items. */
  readonly laneB: LaneBPending;
  /** The devices' channels, over either carrier (M4); M5–M8 set its routes. */
  readonly channels: Channels;
  /** Every remote request's decision (M5); M7 and M8 ask it too (a query's binding, a subscription's re-check). */
  readonly authorizer: Authorizer;
  /** The channel's `call`, `act` and `sub` routes behind the authorizer; M7 and M8 set its executors. */
  readonly gate: Gate;
  /** RL10 (M6): the sminos daemon's socket; its members are the records and checkouts authorization reads. */
  readonly rl10: Rl10;
  /** The checkouts a remote spawn may run in: RL10's projects' presences and MAWS's own projects. */
  readonly checkouts: CheckoutSource;
  /** Actions to their executing side (M7), and the endpoint's own under its ledger. */
  readonly actions: Actions;
  readonly own: EndpointActions;
  /** RL4's queries (M7), answered against the binding the executor stored. */
  readonly queries: Queries;
  /** Subscriptions (M8): the table, lane A's and lane B's planes, and the interest they report. */
  readonly subscriptions: Subscriptions;
  /** P5 O7 M3: the devices' streams (a terminal's bytes, a forwarded port's connections) and the forwards they name. */
  readonly streams: Streams;
  readonly forwards: Forwards;
  readonly planeA: PlaneA;
  readonly planeB: PlaneB;
  /** The question sheet's C6.3: the sheet part of each `cards` subscription (sheet-cards.ts). */
  readonly sheetCards: SheetCards;
  /** C6.3 (§Q5): the sheets' contribution to the count, while this endpoint counts them and `mawsd` gave it the seam; else null. */
  readonly sheetCount: SheetCount | null;
  /** The feeds (P5 O7 M4): a session's `checkout` feed; the machine's `attention` feed (M6). */
  readonly planeFeeds: PlaneFeeds;
  readonly says: MachineSaysFeeds; // RW11 H1
  readonly restarts: MachineRestart; // RW11 H5
  /** Lane B sessions' checkout bounds, which the `checkout` rule and the `checkout` feed both read. */
  readonly checkoutBounds: CheckoutBounds;
  /** P5 O7 M5a: the `artifact` rule's placements per channel, which its decisions, `library.list` and the feed read. */
  readonly artifactRanks = new ArtifactRanks();
  /** P5 O7 M5a2 fix wave 1: what artifact answers say of sessions (session-safe.ts); set with the executors. */
  sessionSafe: SessionSafe | null = null;
  readonly interest: Interest;
  /** Remote reads (M8). */
  readonly calls: Calls;
  /** P5 O7 M5c: the client port across each channel (client-port.ts). */
  readonly clientPorts: ClientPorts;
  /** P5 O7 M5c: each channel's connector leases and Send to runs, re-authorized while they live (leases.ts). */
  readonly leases: Leases;
  /** P5 O7 M5c round 3: each channel's snapshot holds of a remote dashboard, re-authorized while they live (asset-holds.ts). */
  readonly assetHolds: AssetHolds;
  /** The project registry (registry.ts): the machine's projects record, the held records, and the services' seam. */
  readonly registry: Registry;
  /** Phase 3: live machine presence, peer-machine RL2 channels, and local RL10 peer-hello door. */
  readonly peerRpc: PeerRpc;
  /** The project registry's M12: `maws`'s read of the org's projects, the registry's own (Interfaces §H's RegistryRead). */
  get registryRead(): RegistryRead {
    return this.registry;
  }
  /**
   * The UX wave (U9, M2): whether the machine's ceiling, as its policy stands now, refuses a session started from another
   * machine in `mode`: what the services hold a fork from another machine to where they allocate it (mawsd hands it them).
   */
  aboveCeiling(mode: string): boolean {
    return aboveCeiling(mode, this.policy.current(), this.#settingsMode);
  }
  /**
   * The question sheet's C6.1 (§P8): both sides listed `rl2.sheet` on this channel: the device in its `h1`, this endpoint
   * in the `h2` it sent (so not while the name is withheld). The `sheet` feed is served, and the `attention` feed's
   * bodies and a terminal session's sheet items are sent, only where it holds.
   */
  sheetListed(channel: RemoteChannel): boolean {
    return !this.#withheld.has('rl2.sheet') && channel.capabilities.includes('rl2.sheet');
  }
  /**
   * The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q3, V10): this endpoint
   * serves the phone's rows and counts sheets, `rl2.sheet-cards` not withheld (nor `rl2.sheet`, without which it is not
   * listed either).
   */
  sheetCardsOffered(): boolean {
    return !this.#withheld.has('rl2.sheet') && !this.#withheld.has('rl2.sheet-cards');
  }
  /** C6.3 (V10): both sides listed `rl2.sheet-cards` on this channel: the device in its `h1`, this endpoint in the `h2` it sent. */
  sheetCardsListed(channel: RemoteChannel): boolean {
    return this.sheetCardsOffered() && channel.capabilities.includes('rl2.sheet-cards');
  }
  /** RW4: both sides listed `rl2.ready-mark` on this channel. */
  readyMarkListed(channel: RemoteChannel): boolean {
    return !this.#withheld.has('rl2.ready-mark') && channel.capabilities.includes('rl2.ready-mark');
  }
  /** RW6: both sides listed `rl2.ledger-names` on this channel. */
  ledgerNamesListed(channel: RemoteChannel): boolean {
    return !this.#withheld.has(LEDGER_NAMES) && channel.capabilities.includes(LEDGER_NAMES);
  }
  /** RW6: both sides listed `rl2.stated` on this channel. */
  statedListed(channel: RemoteChannel): boolean {
    return !this.#withheld.has('rl2.stated') && channel.capabilities.includes('rl2.stated');
  }
  /** RW10 G7: both sides listed `rl2.fates` on this channel. */
  fatesListed(channel: RemoteChannel): boolean {
    return !this.#withheld.has(FATES_CAPABILITY) && channel.capabilities.includes(FATES_CAPABILITY);
  }
  /** RW6: the machine's ledgers by name, as its devices are told them. */
  readonly ledgerNames: LedgerNames;
  /** P5 O8 M6b: the local door, this machine's own app's record acts and policy read, served by `mawsd` (local-door.ts). */
  readonly local: LocalDoor;
  /** The hosted store's engine (store/engine.ts), where a kind was given; else null. */
  readonly store: StoreEngine | null;
  /** Fleet View's reader, where its kinds are given and on (FV2); else null. */
  readonly #fleet: FleetReader | null;
  /** The board's kind (H3), where mawsd gave its source; else null. */
  readonly #tasks: TaskKind | null;
  /** H8: sminos has restated the machine's sessions since this process started. */
  #engineLinked = false;
  #restated = false;
  /** The `question` kind, where `mawsd` gave it (H4, QS2); else null. */
  readonly #question: QuestionKind | null;
  /** The `closed-question` kind, where `mawsd` gave its source; else null. */
  readonly #closed: ClosedQuestionKind | null;
  /** The `message` kind, where `mawsd` gave it (H5, MS2); else null. */
  readonly #message: MessageKind | null;
  /** The `inbox` kind, and with it the files sent from its messages, where `mawsd` gave it; else null. */
  readonly #inbox: InboxKind | null;
  /** The machine's `defaultMode`, which a `settings` ceiling reads (the user's settings, or a suite's). */
  readonly #settingsMode: () => string;
  /** What `start` subscribed to on mawsd's seam, let go at `stop`. */
  readonly #unseam: Array<() => void> = [];
  readonly #options: EndpointOptions;
  #direct: DirectListener | null = null;
  #directStarted = false;
  #services: EndpointServices | null = null;
  #state: EndpointState | null = null;
  #org: EndpointOrg | null = null;
  #key: SigningKey | null = null;
  /** The latest judgment of the machine's standing (`#judge`): what admits a channel. */
  #speaks = false;
  /** Judgments begun: only the latest one's verdict is taken. */
  #judgments = 0;
  #headHash: string | null = null;
  /** Why the engine host's operation ledger is closed, as its last ledger answer said; null while it answers. */
  #engineHostLedger: { closed: string; by: string | null } | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #syncing: Promise<SyncRead> | null = null;
  /** The highest version a `state` notice announced while the head is short of it (`#syncTo`); 0 when none is. */
  #target = 0;
  /** `stop()` was called: nothing in flight then (a sync, an adoption) opens the link or a timer again. */
  #stopped = false;
  /** Records the hub refused for now, tried again while the connection lasts. */
  readonly #retries = new RecordRetries();
  /** The enrollment under way beside the one in force (RW11 H3); null before `start`. */
  #attempt: HeldAttempt | null = null;
  /** The changes of the enrollment begun, one after another (`EnrollContext.lifecycle`). */
  #lifecycle: Promise<unknown> = Promise.resolve();
  /**
   * 2026-11-06: the paired rig's endpoint of an earlier build (MAWS_E2E=1 alone): the capabilities MAWS_E2E_ENDPOINT_WITHOUT
   * names, a comma list, withheld from its `h2`, so a scene meets a device's old-peer path against this build.
   */
  readonly #withheld: ReadonlySet<string>;
  /** The question sheet's C8 (N21): each sheet's keeper as its last announcement named it, by storage session. */
  readonly #sheetKeepers = new Map<string, string>();
  /** C6.4 (R6): the cards registration's beat, where `mawsd` gave a sink and this build serves the phone's rows; else null. */
  readonly #reach: SheetReachBeat | null;

  constructor(options: EndpointOptions = {}) {
    this.#options = options;
    const env = options.env ?? process.env;
    this.#withheld = new Set(env.MAWS_E2E === '1' ? (env.MAWS_E2E_ENDPOINT_WITHOUT ?? '').split(',').filter(Boolean) : []);
    this.deps = {
      fetch: options.fetch ?? ((input, init) => fetch(input, init)),
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      now: options.now ?? Date.now,
    };
    const log = (line: string) => this.#services?.log(line);
    const sink = options.sheetReach;
    this.#reach = sink === undefined || !this.sheetCardsOffered() ? null : new SheetReachBeat({ sink, reach: () => this.#reachNow(), ...(options.sheetReachBeatMs === undefined ? {} : { beatMs: options.sheetReachBeatMs }), log });
    // the enrollment written, listed or not (what the hosted store's link is named under), and the same while it stands:
    // listed, its delegation (where it has one) not lapsed by the clock, and the endpoint not stopping
    const enrollment = () => {
      const written = this.#state?.enrolled ? this.#state.enrollment : null;
      if (written === null || this.#services === null) return null;
      return { hub: written.hub, credentials: written.credentials, ref: this.#services.machine.ref };
    };
    const target = () => {
      const written = this.#state?.enrolled ? this.#state.enrollment : null;
      if (this.#stopped || written?.state !== 'org-listed') return null;
      if (delegationLapsed(written, this.#org?.ready ? this.#org.head().state : null, this.deps.now())) return null;
      return enrollment();
    };
    // Fleet View's two kinds (FV2), where mawsd gave them: they read the machine's sessions as RL10 holds them, and the
    // machine's owners as the head gives them, through one reader
    const fleet = options.fleet;
    this.#fleet =
      fleet?.on === true
        ? new FleetReader({
            source: fleet.source,
            records: {
              sessions: () => this.rl10.members.sessions(),
              get: (session) => this.rl10.members.get(session),
              recordOf: (session) => this.rl10.members.recordOf(session),
              appSessionId: (session) => this.rl10.members.appSessionId(session),
              onSeen: (listener) => this.rl10.members.onSeen(listener),
            },
            machineOwners: () => this.#ownersRead(),
            kept: keptIn(() => this.#state),
            now: this.deps.now,
            log,
            ...(fleet.timing === undefined ? {} : { timing: fleet.timing }),
          })
        : null;
    // The board's kind (H3, T1), where mawsd gave its source: its stamp reads the sessions as RL10 holds them, and whose
    // its records are is the machine's owners as the head gives them
    const tasks = options.tasks;
    this.#tasks =
      tasks === undefined
        ? null
        : taskKind({
            ...tasks,
            records: {
              recordOf: (session) => this.rl10.members.recordOf(session),
              get: (session) => this.rl10.members.get(session),
              sessions: () => this.rl10.members.sessions(),
              appSessionId: (session) => this.rl10.members.appSessionId(session), // H8: the MAWS session a task's target runs as
              onSeen: (listener) => this.rl10.members.onSeen(listener),
            },
            // the guarded read, as Fleet View's reader has it: a head, certificates or org that moved unbinds what was read
            machineOwners: () => this.#ownersRead(),
            readOnly: () => this.policy.current().read_only,
            scratch: () => {
              if (this.#state === null) throw new Error('the endpoint has not started');
              return this.#state.subdirectory('store-task-files');
            },
            now: this.deps.now,
            log,
            hubReads: () => this.hub.capabilities.includes(RL1_CAPABILITIES.storeWaits), // H5 (MS1, MS14)
          });
    // The hosted store: its engine exists only where a kind was given, and the hello says `store` only then
    // H4: the `question` kind, where mawsd gave it: the machine's sheets, whose it is by the records RL10 holds
    const question = options.question;
    const sheetRecords: QuestionRecords = {
      sessions: () => this.rl10.members.sessions(),
      get: (session) => this.rl10.members.get(session),
      recordOf: (session) => this.rl10.members.recordOf(session),
      linked: () => this.rl10.members.linked(),
      appSessionId: (session) => this.rl10.members.appSessionId(session), // H8: the MAWS session its keeper runs as
      onSeen: (listener) => this.rl10.members.onSeen(listener),
    };
    this.#closed = question?.closed === undefined ? null : new ClosedQuestionKind({ source: question.closed, on: question.on, records: sheetRecords, machineOwners: () => this.#ownersRead(), now: this.deps.now });
    this.#question =
      question === undefined
        ? null
        : new QuestionKind({
            source: question.source,
            on: question.on,
            records: sheetRecords,
            kept: { read: () => this.#state?.sheetSessions() ?? null, write: (sheets) => this.#state?.setSheetSessions(sheets) },
            machineOwners: () => this.#ownersRead(),
            // M4: `stage` reads the binding the standing check reads, and a press's lines are stamped by the device's class
            bindings: options.sheetBindings ?? NO_SHEET_BINDINGS,
            deviceClass: (member, device) => {
              const org = this.#org;
              return org?.ready ? (org.head().state.members.find((m) => m.id === member)?.devices.find((d) => d.id === device)?.class ?? null) : null;
            },
            hubReads: () => this.hub.capabilities.includes(RL1_CAPABILITIES.storeWaits), // H5 (MS1, MS14)
            log,
          });
    // H5: the `message` kind, where mawsd gave it: the journal RL10 feeds, whose a stream is by the records RL10 holds
    const message = options.message;
    this.#message =
      message === undefined
        ? null
        : new MessageKind({
            on: message.on,
            door: message.door,
            records: {
              recordOf: (session) => this.rl10.recordOrGiven(session),
              projectOf: (session) => this.rl10.projectOrGiven(session),
              linked: () => this.rl10.members.linked(),
              onSeen: (listener) => this.rl10.members.onSeen(listener),
            },
            machineOwners: () => this.#ownersRead(),
            machineName: () => (this.#state?.enrolled ? (this.#state.enrollment?.name ?? null) : null),
            journalDir: () => {
              const state = this.#state;
              const of = state?.refusing === null ? state.storeOf() : null;
              return of === null ? null : state!.messageJournalDir(of);
            },
            removeJournal: () => this.#state?.removeMessages(),
            hubReads: () => this.hub.capabilities.includes(RL1_CAPABILITIES.storeWaits),
            now: this.deps.now,
            log,
          });
    const inbox = options.inbox;
    this.#inbox =
      inbox === undefined
        ? null
        : new InboxKind({
            ...inbox,
            machineOwners: () => this.#ownersRead(),
            filesPlace: () => {
              const state = this.#state;
              const of = state?.refusing === null ? state.storeOf() : null;
              return of === null ? null : { dir: state!.messageFilesDir(), of: JSON.stringify([of.org, of.hub, of.recoveryPub, of.ref]) };
            },
            now: this.deps.now,
            log,
          });
    const kinds = [
      ...(options.store?.kinds ?? []),
      ...(fleet === undefined ? [] : fleetKinds(this.#fleet)),
      ...(this.#tasks === null ? [] : [this.#tasks]),
      ...(this.#question === null ? [] : [this.#question.kind]),
      ...(this.#closed === null ? [] : [this.#closed.kind]),
      ...(this.#message === null ? [] : [this.#message.kind]),
      ...(this.#inbox === null ? [] : [this.#inbox.kind, this.#inbox.files.kind]),
    ];
    const byName = new Map(kinds.map((kind) => [kind.name, kind]));
    // The press check's context (press-check.ts), one object for the engine's life: the org's state, the policy and the
    // ranks every other decision reads, the sheet's standing over the same records and bindings, a thread's over Fleet
    // View's reader (FV2), the engine's own link.
    // Read when a press is judged, so the authorizer built below is the one asked.
    const sheetSource = { bindings: options.sheetBindings ?? NO_SHEET_BINDINGS, records: options.authorization?.records ?? null };
    const pressRanks = (member: string) => this.authorizer.ranks(member, this.deps.now());
    const check: PressCheckContext = {
      ref: () => this.#services?.machine.ref ?? null,
      org: () => {
        const org = this.#org;
        return org?.ready ? { head: org.head(), certificates: org.certificates(), tooOld: org.actionsRefusal() !== null } : null;
      },
      link: () => this.store?.link() ?? null,
      readOnly: () => this.policy.current().read_only,
      ranks: pressRanks,
      sheet: {
        ranks: pressRanks,
        dispatch: (...request) => {
          if (this.#services === null) return Promise.reject(new Error('the endpoint has not started'));
          return this.#services.dispatch(...request);
        },
        bindings: sheetSource.bindings,
        records: { record: (target) => (sheetSource.records ?? this.rl10.members).record(target) },
      },
      // FV2: a thread's standing reads the reader's listing and the endpoint's own record of each session's lane
      channel: this.#fleet === null ? undefined : { ranks: pressRanks, threads: this.#fleet, lane: (session) => this.rl10.members.recordOf(session)?.lane ?? null },
      movedTo: (session, member) => this.rl10.movedTo(session, member),
      // H5 (MS11): a reply's standing reads the endpoint's own record of the session, either lane, or the owners it was
      // given to another machine with, and the machine's owners
      converse: { machineOwners: () => this.#ownersRead(), records: { recordOf: (session) => this.rl10.recordOrGiven(session), linked: () => this.rl10.members.linked() } },
      kind: (name) => byName.get(name) ?? null,
      now: this.deps.now,
      log,
      judgedMs: options.store?.timing?.judgedMs ?? STORE_TIMING.judgedMs,
    };
    // H5 (MS13): `press?` is judged on the same context but for its look at the link, which changes nothing: an ask makes
    // no store call, and the engine's `link()` resumes a paused link it finds listed again, which asks passes and a sweep
    const heldCheck: PressCheckContext = { ...check, link: () => this.store?.peekLink() ?? null };
    this.store =
      kinds.length === 0
        ? null
        : new StoreEngine({
            kinds,
            target,
            enrollment,
            http: this.deps,
            send: (frame) => this.hub.send(frame),
            readOrg: () => this.#syncAfter().then((read) => read?.caughtUp === true),
            readOnly: () => this.policy.current().read_only,
            linked: () => this.rl10.members.linked(),
            synced: syncedIn(() => this.#state),
            check,
            answered: answeredIn(() => this.#state),
            scratch: () => {
              if (this.#state === null) throw new Error('the endpoint has not started');
              return this.#state.subdirectory('store-presses');
            },
            hold: (reason) => this.#services?.hold(reason) ?? (() => {}),
            now: this.deps.now,
            log,
            ...(options.store?.timing === undefined ? {} : { timing: options.store.timing }),
          });
    this.hub = new HubLink({
      build: options.build ?? 'unknown',
      now: this.deps.now,
      log,
      capabilities: [RL1_CAPABILITIES.audience, RL1_CAPABILITIES.peers, ...(this.store === null ? [] : [RL1_CAPABILITIES.store])],
      target,
      hooks: {
        welcome: ({ generation, capabilities }) => {
          this.links.hub = { connected: true, generation };
          this.store?.welcomed(capabilities); // the hosted store: `store-ready` to a hub that keeps one
          this.#message?.hubMoved(); // H5 (MS1): whether this welcome lists `store-waits` is in the message kind's stamp
          this.#question?.hubMoved(); // H5 (MS14): and in the question kind's and the board's, whose statuses say what waits only then
          this.#tasks?.hubMoved();
          this.#reach?.judge(); // C6.4 (R6): the link is up
          this.rl10.hubWelcomed();
          this.registry.hubWelcomed();
          this.peerRpc.hubWelcomed(capabilities);
          void this.syncNow();
          void this.#attempt?.look();
          void this.endpointRecords.issue();
          void this.listings.welcome().then(() => this.notifier.welcome());
        },
        ended: () => {
          this.store?.ended();
          this.#message?.hubMoved(); // H5 (MS1): no welcome, no `store-waits`
          this.#question?.hubMoved();
          this.#tasks?.hubMoved();
          this.notifier.ended(); // C6.3 (V16): what is in flight on it is told again at the next welcome
          this.links.hub = { connected: false };
          this.#reach?.judge(); // C6.4 (R6): the link ended, so the phone reaches nothing here
          this.#retries.clear();
          this.#target = 0;
          this.registry.hubEnded();
          this.peerRpc.hubEnded();
        },
        projects: (frame) => this.registry.hubFrame(frame),
        machines: (frame) => this.peerRpc.hubMachines(frame),
        certs: () => void this.#syncAfter(),
        ...(this.store === null ? {} : { storeAsk: (frame: StoreAskFrame) => this.store?.asked(frame) }),
        confirmed: (upTo) => this.notifier.confirmed(upTo), // C6.3 (V16): the hub's relay took the frames up to `upTo`
        state: (version) => void this.#syncTo(version),
        stopped: () => {
          this.#syncRl10();
          void this.#attempt?.look(); // RW11 H3: the credential refused may be the one its attempt took the place of
          void this.#syncAfter(); // or a removed machine's, which still reads the chain up to its removal
        },
        refusal: (refusal) => {
          log(`endpoint: the hub refused a \`${refusal.frame}\` frame: ${refusal.status} ${refusal.error}`);
          this.#refused(refusal);
        },
      },
    });
    const records: RecordsContext = {
      ref: () => this.#services?.machine.ref ?? '',
      key: () => (this.#key === null || this.#state?.machineKey == null ? null : { key: this.#key, keyId: this.#state.machineKey.keyId }),
      head: () => (this.#org?.ready ? { state: this.#org.head().state, certificates: this.#org.certificates() } : null),
      now: this.deps.now,
      send: (frame) => this.hub.send(frame),
      relays: (project) => this.hub.relays(project),
      store: { read: () => this.#state?.listings ?? {}, write: (file) => this.#state?.setListings(file) },
      log,
      listedNow: (session) => this.notifier.listed(session),
      withdrawing: (session, project) => this.notifier.withdrawn(session, project),
    };
    this.listings = new Listings(records);
    this.endpointRecords = new EndpointRecords(records);
    this.notifier = new Notifier({
      send: (frame) => (this.hub.send(frame) ? this.hub.sent : false), // C6.3: the frame's number, which the hub's confirmation names
      listed: (session) => this.listings.listed(session),
      store: { read: () => this.#state?.notified ?? {}, write: (file) => this.#state?.setNotified(file) },
      // C6.3 (V17): what the hub holds of each sheet, only where this endpoint counts sheets (V10)
      ...(this.sheetCardsOffered() ? { sheets: { read: () => this.#state?.sheetCounted ?? null, write: (file: SheetCountedFile) => this.#state?.setSheetCounted(file) } } : {}),
      // H4 (QS15), H5 (MS9): a sheet's new question, and a `wrote`, say their cause while the store syncs the kind on the present link
      ...(this.#question === null && this.#message === null ? {} : { storeSyncs: (kind: 'question' | 'message') => this.store?.syncs(kind) === true }),
      log,
    });
    this.laneB = new LaneBPending({
      dispatch: (owner, name, input) => {
        if (this.#services === null) return Promise.reject(new Error('the endpoint has not started'));
        return this.#services.dispatch(owner, name, input);
      },
      notifier: this.notifier,
      log,
    });
    this.rl10 = new Rl10({
      ledgerNamed: (name) => this.ledgerNames.heard('sminos', name), // RW6
      ...(options.sheetBindings === undefined ? {} : { sheetBindings: options.sheetBindings }),
      stateDir: () => {
        if (this.#services === null) throw new Error('the endpoint has not started');
        return this.#services.machine.stateDir;
      },
      build: options.build ?? 'unknown',
      state: () => this.#state,
      head: () => (this.#org?.ready ? { state: this.#org.head().state, certificates: this.#org.certificates() } : null),
      identity: () => {
        const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
        if (enrollment?.state !== 'org-listed' || this.#services === null) return null;
        return { org: enrollment.org, hub: enrollment.hub, name: enrollment.name, ref: this.#services.machine.ref, enrolled: enrollment.at };
      },
      key: () => records.key(),
      policy: this.policy,
      hub: this.hub,
      listings: {
        report: (report) => this.listings.report(report),
        gone: (session) => this.listings.gone(session),
        refresh: () => this.listings.refresh(),
        holds: (listing, report) => this.listings.holds(listing, report), // C6.3 (V21): a stopped session's listing held across a restart
        qualifies: (report) => this.listings.qualifies(report), // C6.3's walk (M4): a sheet joins its member only where the hub would list it
        listedSessions: () => Object.entries(this.#state?.listings ?? {}).flatMap(([session, entry]) => (isListingGone(entry.record.body) ? [] : [session])),
      },
      relayed: () => {
        this.sheetCount?.relayed(); // C6.3's walk (M4): a join refused as not listable, asked again once its project relays
        this.#reach?.judge(); // C6.4 (R6): the registration names it
      },
      unrelayed: () => this.#reach?.judge(), // C6.4 (R6): sminos's connection ended, and with it every relayed project
      notifier: this.notifier,
      machineOwners: () => this.#machineOwners(),
      dispatch: (owner, name, input) => {
        if (this.#services === null) return Promise.reject(new Error('the endpoint has not started'));
        return this.#services.dispatch(owner, name, input);
      },
      hold: (reason) => this.#services?.hold(reason) ?? (() => {}), // U9: the listing rule's reads, an operation's hold
      behind: () => void this.#syncAfter(),
      // P5 O8 M7b: lane A's to-human entries, to the project channel's journal in the spine
      channel: { record: (entry) => this.#services?.channel.record(entry) },
      // H5 (M3): each `host` message, to the message kind's journal, where mawsd gave the kind
      ...(this.#message === null ? {} : { messages: { take: (m: HostMessage, news: boolean) => this.#message?.take(m, news) } }),
      // H5 (MS13): `press?` answered, and `press` in the welcome, exactly where a kind whose presses reach the words door is on
      wake: (frame) => this.actions.wake(frame),
      ...(message?.on === true || inbox?.on === true ? { press: (frame: Record<string, unknown>) => decidePress(frame, heldCheck) } : {}),
      now: this.deps.now,
      log,
      ...(options.uplink === undefined ? {} : { uplink: options.uplink }),
      ...(options.authorization?.offers === undefined ? {} : { offers: options.authorization.offers }), // P5 O8 M6b: the welcome's `record`
      registry: { directory: () => this.registry.directory() },
      peerDirectory: () => {
        const ref = this.#services?.machine.ref;
        if (!ref) return undefined;
        const pol = this.policy.current();
        return {
          hubConnected: this.peerRpc.presence.ready,
          selfRef: ref,
          selfStatus: {
            sminosPeerRpc: this.rl10.peerRpcSupported,
            readOnly: pol.read_only,
            allowPeerRpc: allowsPeerRpc(pol),
            ceiling: this.peerRpc.effectiveCeiling(),
          },
          presence: (r) => this.peerRpc.presence.get(r),
          recordsByMachine: () => this.registry.recordsByMachine(),
        };
      },
      peerDoor: {
        hello: (conn) => this.peerRpc.handleDoorHello(conn),
        frame: (conn, frame) => this.peerRpc.handleDoorFrame(conn, frame),
      },
    });
    this.registry = new Registry({
      ref: () => (this.#services?.machine.ref ?? '') as MachineRef,
      enrollment: () => {
        const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
        return enrollment === null ? null : { org: enrollment.org, name: enrollment.name };
      },
      key: () => records.key(),
      head: () => records.head(),
      now: this.deps.now,
      hub: { send: (frame) => this.hub.send(frame), capabilities: () => this.hub.capabilities },
      sminos: () => this.rl10.sminosView(),
      source: options.projectsSource ?? null,
      state: () => this.#state,
      restate: () => void this.rl10.restate(),
      locationsKept: (gen, ms) => this.rl10.locationsKept(gen, ms),
      log,
    });
    this.rl10.onLink((connected) => {
      if (connected) this.registry.sminosLinked();
      this.registry.knownMoved();
      // The RL10 hello already restates the directory and revocations immediately after these listeners.
      this.peerRpc.publishStatus();
    });
    this.rl10.onProjects(() => this.registry.knownMoved());
    this.channels = new Channels({
      identity: () => this.#identity(),
      org: () => (this.#identity() === null ? null : this.#org),
      adopt: (states, transitions) => this.#org?.adopt(states, transitions) ?? Promise.resolve(),
      rights: (member) => this.#rights(member),
      hold: (reason, standing?: boolean) => this.#services?.hold(reason, standing) ?? (() => {}),
      counts: (counts) => (this.links.channels = counts),
      log,
      now: this.deps.now,
      pingMs: options.pingMs,
      refreshed: () => {
        this.planeFeeds.rightsMoved(); // P5 O7 M5c: the `artifacts` feeds' rights (an owner's sheet's events) read again
        this.artifactRanks.clear(); // P5 O7 M5a: a `caps` refresh drops every artifact placement
        this.streams.recheck();
      },
      admitted: (channel) => {
        this.clientPorts.admit(channel); // P5 O7 M5c
        if (this.ledgerNamesListed(channel)) this.ledgerNames.admit(channel); // RW6
      },
    });
    this.clientPorts = new ClientPorts({ services: () => this.#services, log });
    const selfRl10 = this.rl10;
    this.peerRpc = new PeerRpc({
      identity: () => {
        const id = this.#identity();
        const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
        if (id === null || enrollment === null) return null;
        return {
          org: enrollment.org,
          ref: id.ref,
          name: enrollment.name,
          key: id.key,
          build: id.build,
          capabilities: ['peer-rpc'],
          ...(enrollment.cert !== undefined ? { cert: enrollment.cert } : {}),
        };
      },
      target,
      org: () => (this.#identity() === null || !this.#org?.ready ? null : this.#org),
      adopt: (states, transitions) => this.#org?.adopt(states, transitions) ?? Promise.resolve(),
      policy: () => this.policy.current(),
      settingsMode: () => this.#settingsMode(),
      sendHub: (frame) => this.hub.send(frame),
      syncAfter: () => this.#syncAfter(),
      rl10: {
        get peerRpcSupported() {
          return selfRl10.peerRpcSupported;
        },
        sessionOwners: (sessionId) => {
          if (!selfRl10.connected || !selfRl10.members.linked() || selfRl10.members.restating) return null;
          const m = selfRl10.members.get(sessionId);
          return m?.owners ?? null;
        },
        peerRpc: (peerRef, msg, fp) => selfRl10.peerRpc(peerRef, msg, fp),
        peerQuery: (peerRef, opId, opCreated) => selfRl10.peerQuery(peerRef, opId, opCreated),
        peerTombstone: (peerRef, opId, opCreated) => selfRl10.peerTombstone(peerRef, opId, opCreated),
        onPeerResult: (listener) => selfRl10.onPeerResult(listener),
        restate: () => void selfRl10.restate(),
      },
      now: this.deps.now,
      log,
    });
    this.policy.onChange(() => this.peerRpc.policyMoved());
    this.hub.setChannels(this.peerRpc.wrapRelayedChannels(this.hub, this.channels.relay(this.hub)));
    const authorization = options.authorization ?? {};
    const home = authorization.home;
    this.checkoutBounds = new CheckoutBounds(home === undefined ? undefined : () => [home]);
    this.checkouts = authorization.checkouts ?? (options.projects === undefined ? this.rl10.members : anyCheckout(this.rl10.members, options.projects));
    const setupHome = authorization.setup;
    const setup = new MachineSetup(setupHome === undefined ? undefined : () => setupHome); // P5 O7 M9: the authorizer's and the folder list's
    this.#settingsMode = authorization.settingsMode ?? (() => settingsDefaultMode(homedir()));
    // The record source every decision, cut and standing check reads, and (the question sheet's C6.1) the index's bindings:
    // one each, so a suite's fakes govern every path
    const recordSource = authorization.records ?? this.rl10.members;
    const sheetBindings = options.sheetBindings ?? NO_SHEET_BINDINGS;
    const ranks = (member: string) => this.authorizer.ranks(member, this.deps.now());
    const ended = new Statements({ given: () => this.rl10.statesOwners, ask: (session) => this.rl10.ownership(session) }); // RW10 X8
    // N20: an endpoint whose `rl2.sheet` is withheld offers none of the sheet's rows and not its feed, as a build without it
    const offers = this.#withheld.has('rl2.sheet') ? withoutSheet(authorization.offers ?? OFFERS) : authorization.offers;
    const sheetListed = (channel: RemoteChannel) => this.sheetListed(channel);
    const sheetCardsListed = (channel: RemoteChannel) => this.sheetCardsListed(channel);
    let folderAsker: (member: string) => Promise<FolderAsker | null> = () => Promise.resolve(null);
    this.authorizer = new Authorizer({
      alone: async (member, now) => this.#state ? theirsAlone(this.#state, member, now) : () => false,
      folderAsker: (member) => folderAsker(member).catch(() => null),
      ref: () => this.#services?.machine.ref ?? null,
      org: () => {
        const org = this.#org;
        return org?.ready ? { head: org.head().state, certificates: org.certificates(), tooOld: org.actionsRefusal() !== null } : null;
      },
      rights: (member) => this.#rights(member),
      policy: () => this.policy.current(),
      settingsMode: this.#settingsMode,
      records: recordSource,
      checkouts: this.checkouts,
      checkoutBounds: this.checkoutBounds,
      artifacts: this.artifactRanks,
      leases: { lease: (client, leaseId) => this.leases.lease(client, leaseId), run: (client, runId) => this.leases.run(client, runId), consents: (client, runId) => this.leases.consents(client, runId) }, // P5 O7 M5c
      dispatch: (...request) => {
        if (this.#services === null) return Promise.reject(new Error('the endpoint has not started'));
        return this.#services.dispatch(...request);
      },
      log: (line) => log(line),
      webauthn: {
        origin: () => this.#webOrigin(),
        counter: (credentialId) => this.#state?.webauthn[credentialId] ?? 0,
        setCounter: (credentialId, counter) => this.#state?.setWebAuthn({ ...this.#state.webauthn, [credentialId]: counter }),
      },
      stamp: () => this.#state?.ledger,
      setup,
      sminos: () => this.rl10.sminosCapabilities(), // P5 O8 M6b: the record acts, while sminos advertises `record`
      members: this.rl10.members, // P5 O8 M6b: the `record` rule's lane B placement
      offers,
      sheetCards: this.sheetCardsOffered(), // C6.3 (V10): the phone's class names the sheet only from this build
      gradeOf: authorization.gradeOf,
      registry: authorization.registry,
    });
    this.gate = new Gate({ authorize: (request, who, now) => this.authorizer.authorize(request, who, now), records: recordSource, now: this.deps.now, log });
    // A channel's request names its asker (P5 O7 M2: the channel's `ClientRef`), which goes on as given.
    const dispatch: EndpointServices['dispatch'] = (...request) => {
      if (this.#services === null) return Promise.reject(new Error('the endpoint has not started'));
      return this.#services.dispatch(...request);
    };
    this.ledgerNames = new LedgerNames({
      dispatch,
      dir: () => {
        if (this.#services === null) throw new Error('the endpoint has not started');
        return this.#services.machine.stateDir;
      },
      engineLinked: () => this.#engineLinked,
      engineHostLedger: (answer) => this.#engineLedger(answer),
      engineHostDoubted: () => this.#engineLinked && this.#engineHostLedger !== null && (this.#engineHostLedger.by === null || this.#engineHostLedger.by !== this.#engineHostNow()),
      retryMs: options.subscriptions?.recheckRetryMs?.[0],
      log,
    });
    // P5 O8 M6b: where a lane B listing's record is, one way for `record.policy` and the record acts (desk 632 P2)
    const placeListingRecord = (appSessionId: string) => placeRecord(appSessionId, { dispatch, log, members: this.rl10.members });
    this.leases = new Leases({
      authorize: (request, who, now) => this.authorizer.authorize(request, who, now),
      dispatch,
      artifacts: this.artifactRanks,
      now: this.deps.now,
      log,
      recheckRetryMs: options.subscriptions?.recheckRetryMs,
    });
    this.assetHolds = new AssetHolds({
      authorize: (request, who, now) => this.authorizer.authorize(request, who, now),
      dispatch,
      artifacts: this.artifactRanks,
      now: this.deps.now,
      log,
      recheckRetryMs: options.subscriptions?.recheckRetryMs,
    });
    // RW10 G11: a member owner's list of changes to the machine's setup
    const customizer = new Customizer({
      dir: () => {
        if (this.#services === null) throw new Error('the endpoint has not started');
        return this.#services.machine.stateDir;
      },
      dispatch,
      engineHostOffers: (capability) => this.#services?.engineHostOffers(capability) === true,
      ranks: (member) => this.authorizer.ranks(member, this.deps.now()),
      closed: () => this.#closedToActs(),
      now: this.deps.now,
      log: (line) => log(line),
    });
    this.own = new EndpointActions({
      customizer,
      stateDir: () => {
        if (this.#services === null) throw new Error('the endpoint has not started');
        return this.#services.machine.stateDir;
      },
      grant: (value) => this.#grant(value),
      deliver: (states, transitions) => this.#deliver(states, transitions),
      openForward: async (who, port) => {
        // The act was decided before this ran: the sender's `shell` is decided again now, and the forward made in the same
        // step as that answer, so a grant ended meanwhile makes none (a later end removes it at its re-check).
        const made = await this.streams.decide('forward.open', who, { ...who, clientClass: 'native-mac' }, () => this.forwards.open(who, port));
        if (!made.ok) return { ok: false, error: { code: made.reason } };
        if (made.value === null) return { ok: false, error: { code: 'busy' } };
        return { ok: true, value: { forward: made.value.id, port } };
      },
      holdForward: (device, forward, channel) => void this.forwards.hold(device, forward, channel),
      // P5 O17 M9a: `machine.browserControl`'s epoch, read from `mawsd`'s route as the act runs (none before the start)
      restart: (member, args) => this.restarts.restart(member, args), // RW11 H5
      browserInventory: (appSessionId) => this.#services?.browser.inventory(appSessionId as AppSessionId) ?? { epoch: '', state: 'unavailable' },
      now: this.deps.now,
      log: (line) => log(line),
    });
    // P5 O7 M5a2 fix wave 1: what artifact answers say of sessions, one projection for the calls, the acts and the queries.
    const sessionSafe = new SessionSafe({ ranks: (member) => this.authorizer.ranks(member, this.deps.now()) });
    this.sessionSafe = sessionSafe;
    const waits = () => !this.#engineLinked || this.#services?.engineHostLists(ENGINE_WAITED_SENDS_CAPABILITY) === true;
    this.actions = new Actions({
      standings: () => standings,
      wakeWaited: async (...args) => this.#services?.wakeWaited?.(...args) ?? 'again',
      wakePressed: async (...args) => (this.#services?.wakePressed === undefined ? { step: 'undelivered', why: 'busy' } : this.#services.wakePressed(...args)),
      sessionSafe,
      freshness: new Freshness(),
      own: this.own,
      rl10: this.rl10,
      dispatch,
      hold: (reason, standing?: boolean) => this.#services?.hold(reason, standing) ?? (() => {}),
      engineHostLedger: (answer) => this.#engineLedger(answer),
      offers,
      leases: this.leases, // P5 O7 M5c
      ranks, // the question sheet's C6.1: a sheet act's standing check
      bindings: sheetBindings,
      records: recordSource,
      engineHostLists: (capability) => this.#services?.engineHostLists(capability) ?? false, // a turn-bound Stop, a request-bound answer
      now: this.deps.now,
      log,
    });
    this.queries = new Queries({
      ledgerNamed: (executor, name) => this.ledgerNames.heard(executor, name), // RW6
      sessionSafe,
      authorize: (request, who, now) => this.authorizer.authorize(request, who, now),
      own: this.own,
      rl10: this.rl10,
      dispatch,
      engineHostLedger: (answer) => this.#engineLedger(answer),
      // P5 O8 M6b: a record act's lane B session, as the members join holds it
      placeSminos: (session) => {
        const app = this.rl10.members.get(session)?.lane === 'B' ? this.rl10.members.appSessionId(session) : null;
        return app === null ? { lane: 'A', session } : { lane: 'B', session, appSessionId: app };
      },
      ranks, // the question sheet's C6.1: a sheet act's placement and its reply's standing check
      bindings: sheetBindings,
      records: recordSource,
      sheetCards: this.sheetCardsOffered(), // C6.3 (V5, V10): the phone's class queries a put only from this build
      waking: (member, opId) => this.actions.waking(member, opId),
      neverCame: (member, opId) => this.actions.neverCame(member, opId), // RW10 G2
      putRunning: (member, opId) => this.actions.retrying(member, opId), // C8: a put whose second send may still come
      now: this.deps.now,
      log,
    });
    this.rl10.onResult((result) => this.actions.result(result));
    const seams = options.subscriptions ?? {};
    this.forwards = new Forwards({ log, resumeMs: seams.resumeMs });
    this.streams = new Streams({
      activity: () => this.#services?.activity?.(), // P5 Decision Log 273
      authorize: (request, who, now) => this.authorizer.authorize(request, who, now),
      dispatch,
      // P5 O7 M5b: an `http` read open's request, to the machine's artifact endpoint (read when asked: a suite may replace it).
      artifacts: {
        fetch: (request) => (this.#services === null ? Promise.reject(new Error('the endpoint has not started')) : this.#services.artifacts.fetch(request)),
      },
      // P5 O7 M5b: a `document` read open's channel, in the endpoint's range (read when asked, as above).
      documents: {
        open: (message) => this.#services?.documents.open(message) ?? false,
        close: (channel) => this.#services?.documents.close(channel),
        frame: (channel, bytes) => this.#services?.documents.frame(channel, bytes) ?? false,
      },
      // P5 O17 M9a: a `browser.screencast` read open's subscription, to `mawsd`'s feed seam (read when asked, as above).
      browser: {
        open: (input, sink) => (this.#services === null ? Promise.reject(new Error('the endpoint has not started')) : this.#services.browser.open(input, sink)),
      },
      own: this.own,
      forwards: this.forwards,
      now: this.deps.now,
      log,
      resumeMs: seams.resumeMs,
      recheckRetryMs: seams.recheckRetryMs,
      transmitDeadlineMs: seams.transmitDeadlineMs,
    });
    // P5 O7 M5a: before the subscriptions' re-check (registered below), so a feed re-checked on the change reads afresh.
    // P5 O7 M5b: then every read stream whose decision the change moved is authorized again.
    this.#unseam.push(
      recordSource.onChange((target) => {
        this.artifactRanks.dropSession(target);
        this.streams.accessMoved();
        ended.moved(target.session); // RW10 X8
        this.calls.accessChanged(target.session); // the question sheet's C7: a history read's sheet verdicts taken before it are none
      }),
    );
    this.interest = new Interest({ interest: () => this.#services?.interest ?? null, log, resumeMs: seams.resumeMs });
    this.planeA = new PlaneA({
      wakes: () => this.rl10.sminosCapabilities()?.includes('send.waking') === true,
      send: (frame) => this.rl10.send(frame),
      connected: () => this.rl10.connected,
      member: (session) => {
        const member = this.rl10.members.get(session);
        return member === null ? null : { project: member.project, lane: member.lane, ...(member.launch === undefined ? {} : { launch: member.launch }) };
      },
      log,
      ringBytes: seams.ringBytes,
      backlogBytes: seams.backlogBytes,
      resumeMs: seams.resumeMs,
    });
    // The host in a handover hasn't welcomed us yet, not evidence of a downgrade.
    this.planeB = new PlaneB({ dispatch, engineHostLists: (capability) => this.#services?.engineHostOffers(capability) ?? false, log, backlogBytes: seams.backlogBytes, sheetCardsListed }); // C6.3 (V13): a stopped session's cards
    // C6.3 (§Q4): the sheet part a `cards` subscription carries, by the one resolver at ownership
    this.sheetCards = new SheetCards({ dispatch, ranks, bindings: sheetBindings, records: recordSource, sheetCardsListed, log, recheckRetryMs: seams.recheckRetryMs });
    // C6.3 (§Q5): the sheets' waiting questions in the count, by the one resolver, from this build only (V10)
    const sheets = options.sheets;
    this.sheetCount =
      sheets === undefined || !this.sheetCardsOffered()
        ? null
        : new SheetCount({
            sheets,
            bindings: sheetBindings,
            records: recordSource,
            notifier: this.notifier,
            members: this.rl10.members,
            retry: {
              get: () => this.#state?.sheetCounted?.retry ?? null,
              set: (retry) => {
                const state = this.#state;
                if (state === null || state.refusing !== null) return;
                state.setSheetCounted({ v: 1, sheets: state.sheetCounted?.sheets ?? null, retry });
              },
            },
            log,
            ...(seams.recheckRetryMs === undefined ? {} : { recheckRetryMs: seams.recheckRetryMs }),
          });
    // P5 O8 M7b fix wave: the channel's cursors, under a key in the endpoint's own state (channel-cursors.ts).
    const channelCursors = new ChannelCursors(() => {
      if (this.#state === null) throw new Error('the endpoint has not started');
      return this.#state.subdirectory('channel');
    });
    // RW9 F1: a member owner as the services take them, and null for anyone else; the enrollments are `standings`' below
    folderAsker = async (member) => {
      const held = standings.org();
      if (held === null) throw new Error('no org state is held');
      const owners = await machineOwners(held.org.head().state, held.machine, held.org.certificates(), new Date(this.deps.now()));
      if (owners === null || owners === 'org' || !owners.includes(member)) return null;
      return { enrollment: await standings.enrollments.word(held.org, member, held.machine), opened: setup.openedBy(member) };
    };
    const standings: StandingContext = {
      org: () => (this.#org?.ready && this.#services !== null ? { org: this.#org, machine: this.#services.machine.ref } : null),
      linked: () => authorization.records !== undefined || this.rl10.members.linked(),
      enrollments: new Enrollments({
        file: () => {
          if (this.#state === null) throw new Error('the endpoint has not started');
          return join(this.#state.subdirectory('standing'), 'enrollments.json');
        },
        log,
      }),
      now: this.deps.now,
    };
    // RW11 H5: what a press on this machine's page would stop, and the press (machine-restart.ts)
    this.restarts = new MachineRestart({
      customizing: () => customizer.running(),
      renew: () => this.#services?.renew ?? null,
      ranks: (member) => this.authorizer.ranks(member, this.deps.now()),
      closed: () => this.#closedToActs(),
      sessions: () => ({
        held: this.#heldSessions().map((held) => ({ ...held, listed: held.listingId !== null && isListed(held.member, held.member.lane === 'B' ? this.rl10.members.recordSays(held.listingId) : null) })),
        whole: this.rl10.connected && this.#restated && !this.rl10.members.restating,
      }),
      appOf: (session) => sheetBindings.of(session)?.appSessionId ?? null,
      // as `placeRecord` finds it (targets.ts); one the index names that sminos hasn't named yet isn't any that is here
      current: (app) => (sheetBindings.ready() ? sheetBindings.conversationOf?.(app) : null) ?? this.rl10.members.recordMember(app),
      indexed: () => sheetBindings.ready(),
      chatsClosed: () => this.#engineHostLedger,
    });
    // RW11 H1: what this machine says of itself (machine-says.ts): the `machine` feed and `machine.check`
    this.says = new MachineSaysFeeds({
      parts: () => this.#services?.parts ?? null,
      rights: async (member) => {
        const ref = this.#services?.machine.ref;
        const org = this.#org;
        if (ref === undefined || !org?.ready) return { rights: [], owner: false };
        const owners = await machineOwners(org.head().state, ref, org.certificates(), new Date(this.deps.now()));
        return { rights: await this.#rights(member), owner: Array.isArray(owners) && owners.includes(member) };
      },
      stamp: () => [this.#org?.ready ? this.#org.head() : null, this.#org?.ready ? this.#org.certificates() : null, this.#state?.ledger ?? null, this.policy.current().read_only],
      closed: () => (this.policy.current().read_only ? 'read-only' : this.#org?.ready && this.#org.actionsRefusal() !== null ? 'org-old' : null),
      turnsAt: () => (this.#org?.ready ? this.#org.actionsUntil() : null),
      sminos: () => this.rl10.sminosHere(),
      coverageChanged: () => this.planeFeeds.coverageChanged(),
      chatsClosed: () => this.#engineHostLedger !== null,
      now: this.deps.now,
      log,
    });
    this.#unseam.push(this.policy.onChange(() => this.says.accessMoved()), this.rl10.onLink((connected) => this.says.sminosLinked(connected)));
    this.planeFeeds = new PlaneFeeds({
      says: this.says,
      terminalCoverage: (channel) => !this.#withheld.has('rl2.terminal-coverage') && channel.capabilities.includes('rl2.terminal-coverage') ? this.rl10.members.linked() || this.says.noSminos() : null,
      dispatch,
      bounds: this.checkoutBounds,
      ranks: (member, earlier) => this.authorizer.ranks(member, this.deps.now(), earlier),
      ended,
      artifacts: this.artifactRanks,
      leases: this.leases,
      browser: () => this.#services?.browser ?? null, // P5 O17 M9a: a session's `browser.inventory` feed
      folderAsker,
      machine: () => this.#services?.machine.ref ?? null,
      cursors: channelCursors, // P5 O8 M7b fix wave: its entries' cursors, history's too
      owners: () => this.#ownersRead(), // P5 O8 M6a: whose reading a `session.changed` carries as it is
      log,
      backlogBytes: seams.backlogBytes,
      // the question sheet's C6.1: the `sheet` feed and the `attention` feed's sheet items, by the one resolver
      sheetListed,
      bindings: sheetBindings,
      sessions: () => this.rl10.members.sessions(), // RW10 G3
      summariesPaceMs: seams.summariesPaceMs,
      records: recordSource,
      recheckRetryMs: seams.recheckRetryMs,
      fatesListed: (channel) => this.fatesListed(channel),
      stated: {
        waits,
        listed: (channel) => this.statedListed(channel),
        standing: (sub) => standingOf(standings, sub.target === null ? null : recordSource.record(sub.target), sub.channel.member),
      },
    });
    this.#unseam.push(this.rl10.members.onSeen((what) => {
      this.planeFeeds.standingsMoved();
      if (what === 'opened' || what === 'ended' || what === 'done') this.planeFeeds.coverageChanged();
    })); // RW6: the link's end and return, and a revision alone
    this.rl10.onSession((message) => this.planeA.message(message));
    this.rl10.onPending((project, raised) => this.planeA.pendingSet(project, raised));
    this.rl10.onLink((connected) => connected || this.planeA.linkLost());
    this.subscriptions = new Subscriptions({
      marks: (channel) => this.readyMarkListed(channel),
      recheckRetryMs: seams.recheckRetryMs,
      transmitDeadlineMs: seams.transmitDeadlineMs,
      authorize: (request, who, now) => this.authorizer.authorize(request, who, now),
      planes: { A: this.planeA, B: this.planeB, feeds: this.planeFeeds },
      parts: this.sheetCards, // C6.3
      interest: this.interest,
      records: recordSource,
      now: this.deps.now,
      log,
    });
    this.calls = new Calls({
      engineParked: () => this.#services?.engineParked?.() === true,
      searchOwners: () => {
        const can = this.rl10.sminosCapabilities();
        return can?.includes('ownership') ? can.includes('ownerships') ? 'many' : 'single' : null;
      },
      ownerships: sessions => this.rl10.ownerships(sessions),
      ownership: (session, afterPacking) => this.rl10.ownership(session, afterPacking),
      watchEngine: (session, changed) => {
        const services = this.#services;
        if (!services) { changed(); return () => {}; }
        const off = services.onEvent((owner, message) => {
          if (owner !== 'engine-host' || message.name !== 'session.status') return;
          const status = (message.payload as { status?: { engineSessionId?: string | null; process?: string } })?.status;
          if (status?.process !== 'exited' && (!status?.engineSessionId || (typeof session === 'string' ? status.engineSessionId === session : session.has(status.engineSessionId)))) changed();
        });
        // mawsd reports the current generation synchronously on attachment.
        let generation: number | undefined;
        const link = services.onUpstream(status => {
          if (!status.connected || (generation !== undefined && generation !== status.generation)) changed();
          generation = status.generation;
        });
        return () => { off(); link(); };
      },
      stillAdmitted: (channel) => this.channels.stillAdmitted(channel),
      standings, waits,
      dispatch,
      subscription: (channel, sub) => this.subscriptions.get(channel, sub),
      opened: (channel, app) => this.subscriptions.whenOpened(channel, app), // RW5
      upstreamOf: (sub) => this.planeA.upstreamOf(sub),
      toSminos: (frame) => this.rl10.send(frame),
      members: () => this.#heldSessions(),
      records: recordSource,
      machineOwners: () => this.#machineOwners(),
      recordFor: (report) => this.listings.recordFor(report),
      recordSays: (listingId) => this.rl10.members.recordSays(listingId), // U9: a lane B listing follows its record
      ranks: (member, earlier) => this.authorizer.ranks(member, this.deps.now(), earlier),
      ended,
      sessionSafe,
      leases: this.leases, // P5 O7 M5c
      artifacts: this.artifactRanks,
      assetHolds: this.assetHolds, // P5 O7 M5c round 3
      offers,
      now: this.deps.now, // P5 O7 M5c review 1: an acquisition's bound, on the gate's clock
      ...(options.acquireWithinMs === undefined ? {} : { acquireWithinMs: options.acquireWithinMs }),
      engineHostLists: (capability) => this.#services?.engineHostLists(capability) ?? false, // P5 O7 M8
      engineHostOffers: (capability) => this.#services?.engineHostOffers(capability) ?? false, // RW10 X9
      setup,
      cursors: channelCursors,
      readerMoved: (member, appSessionId) => this.planeFeeds.readerMoved(member, appSessionId), // P5 O8 M6a: their other devices
      sminos: () => this.rl10.sminosCapabilities(), // P5 O8 M6b: `record.policy`
      restated: () => this.#restated || (this.rl10.members.sessions().length > 0 && !this.rl10.members.restating), // H8: `endpoint.listings`
      placeRecord: placeListingRecord, // the record acts' placement (desk 632 P2)
      grants: (member) => this.#grants({ member }), // P5 O8 M4b
      machineCheck: (channel) => this.says.check(channel), // RW11 H1
      machineStops: (member, input) => this.restarts.stops(member, input), // RW11 H5
      customizing: (member, input) => customizer.customizing(member, input), // RW10 G11
      sheetBindings, // the question sheet's C6.1
      sheetListed, // the question sheet's C6.1: `attention.list`'s terminal sheet items
      log,
    });
    this.gate.setExecutors({
      act: (channel, m, decision) => this.actions.execute(channel, m, decision),
      call: (channel, m, decision) => this.calls.execute(channel, m, decision),
      sub: (channel, m, decision) => this.subscriptions.start(channel, m, decision),
      subRefused: (channel, m, reason) => this.subscriptions.refused(channel, m, reason),
      subOver: (channel, m) => this.subscriptions.get(channel, m.sub)?.message !== m, // RW8
      actRefused: (channel, m, reason, pastFloor) => (pastFloor === undefined ? this.actions.refused(channel, m, reason) : this.actions.refusedPastFloor(channel, m, reason, pastFloor)), // P5 O7 M5c review 1; the question sheet's C6.1
    });
    const { sub: gatedSub, ...gated } = this.gate.routes();
    this.channels.setRoutes({
      ...gated,
      act: (channel, m) => this.actions.receive(channel, m, gated.act),
      query: (channel, m) => this.queries.route(channel, m),
      sub: (channel, m) => this.subscriptions.receive(channel, m, gatedSub),
      credit: (channel, m) => this.subscriptions.credit(channel, m),
      unsub: (channel, m) => this.subscriptions.unsub(channel, m),
      stream: (channel, m) => this.streams.receive(channel, m),
      clientAnswer: (channel, m) => this.clientPorts.answer(channel, m), // P5 O7 M5c
    });
    // P5 O8 M6b: an act through the local door takes a channel's route once the door's own checks passed
    this.local = new LocalDoor({
      head: () => (this.#org?.ready ? this.#org.head().state : null),
      certificates: () => (this.#org?.ready ? this.#org.certificates() : NO_CERTIFICATES), // P5 O8 M4b: a grant's verification
      now: this.deps.now,
      act: (channel, m) => this.actions.receive(channel, m, gated.act),
      policy: (input) => this.#localPolicy(input, authorization.records ?? this.rl10.members, placeListingRecord),
      grants: async () => (await this.#grants('owners'))(), // P5 O8 M4b: as the machine's owners' member
      log,
    });
  }

  /** The machine's sessions as sminos reports them, each with the id it is listed under (null: not yet) and its target. */
  #heldSessions(): HeldSession[] {
    return this.rl10.members.sessions().flatMap((session) => {
      const member = this.rl10.members.get(session);
      if (member === null) return [];
      const listingId = this.rl10.members.listingId(session);
      const target: SessionTarget = member.lane === 'A' ? { lane: 'A', session } : { lane: 'B', session, appSessionId: listingId ?? '' };
      return [{ member, listingId, target }];
    });
  }

  /**
   * P5 O8 M6b: `record.policy` through the local door, as the machine's owners' member (P5 Decision Log 36's local
   * reader): the sessions any of the machine's owners owns (record-policy.ts). The desk track's review 632: the owners are
   * those of the head and certificates the answer goes under (P1: a head that moved while they were read is read again,
   * up to LOCAL_POLICY_READS times, then `unavailable`), each lane B listing is read on the record its acts change (P2,
   * `place`), and sminos is as it stands when the answer goes (P3).
   */
  async #localPolicy(input: unknown, records: RecordSource, place: (appSessionId: string) => Promise<RecordPlacement>): Promise<DoorCallAnswer> {
    const before = unsupported(this.rl10.sminosCapabilities());
    if (before !== null) return before;
    const named = typeof input === 'object' && input !== null && typeof (input as { session?: unknown }).session === 'string' ? (input as { session: string }).session : undefined;
    for (let reads = 0; reads < LOCAL_POLICY_READS; reads++) {
      const read = this.#ownersRead();
      const owners = await read.owners;
      const placed = await placeListings(this.#heldSessions(), place, named);
      if (!read.stands()) continue;
      // from here to the answer in one step: the head, the certificates and sminos as they are when it goes
      const now = unsupported(this.rl10.sminosCapabilities());
      if (now !== null) return now;
      const owned = (target: SessionTarget) => {
        const record = records.record(target);
        return owners.some((owner) => owns(record, owner, owners));
      };
      return { ok: true, output: { supported: true, policies: policies(this.#heldSessions(), placed, owned, named, (input as { coOwners?: true } | null)?.coOwners ? owners : undefined) } };
    }
    this.#services?.log(`endpoint: a local record.policy found the machine's owners moved under each of ${LOCAL_POLICY_READS} reads; answered unavailable`);
    return { ok: false, code: 'unavailable' };
  }

  async start(services: EndpointServices): Promise<void> {
    this.#services = services;
    const log = (line: string) => services.log(line);
    const state = EndpointState.open(services.machine.stateDir, { log, now: this.deps.now });
    const org = new EndpointOrg(state, {
      log,
      now: this.deps.now,
      adopting: (previous, adopted) => {
        if (endGrantsOfRemoved(state, previous, adopted)) log(`endpoint: the org removed this machine: every grant on it ended`);
      },
    });
    org.onAdopted((change) => this.#adopted(change));
    org.onCertificates(() => {
      // P5 O7 M5b: a certificate set moves every decision taken under the one before (the machine's owners read through it),
      // so the streams are held and authorized again at once, as at a `caps` refresh, the artifact placements dropped first;
      // and every subscription and resumable cursor, as at a new head (the desk track's certificates parity).
      this.artifactRanks.clear();
      this.streams.recheck();
      this.subscriptions.recheck();
      this.peerRpc.adopted();
      void this.#judge();
      void this.rl10.adopted();
      this.registry.adopted();
      this.#fleet?.headMoved(); // FV2: the machine's owners, which a session's `@machine` resolves to, may have moved
      this.#tasks?.headMoved(); // H3: the machine's owners, whose the board's records are, may have moved
      this.#question?.headMoved(); // H4: likewise for whose a sheet is
      this.#closed?.headMoved();
      this.#message?.headMoved(); // H5: likewise for whose a stream is
      this.#inbox?.headMoved(); // whether the machine has one owner, whose words its replies are
    });
    this.#state = state;
    this.#org = org;
    this.#attempt = new HeldAttempt({
      state,
      org,
      deps: this.deps,
      log,
      hold: () => services.hold('the look at an enrollment under way'),
      recordsMoved: () => this.enrollContext().recordsMoved(),
      switched: (key, head, resumed) => {
        this.enrollContext().keyChanged(key);
        // another chain than the one held before: everything that follows a head follows this one
        if (head !== null) this.#adopted({ previous: null, head, rewound: false, removed: { members: [], devices: [], keys: [] } });
        else if (resumed && org.ready) this.#follow(org.head(), false);
      },
      interrupted: () => {
        // What is on disk is part the one enrollment and part the other: no key speaks, over any channel or link, until
        // `switched`, or a restart, which finishes the change before it serves.
        this.#key = null;
        this.#judgments++;
        this.#speaks = false;
        this.#syncRl10();
        this.peerRpc.closeAll('removed');
        this.channels.keyReplaced('');
        void this.hub.stop();
        this.hub.reset();
        this.links.hub = { connected: false };
        this.#reach?.judge();
        this.registry.statementsMoved();
      },
    });
    // What notify told the hub before a restart, read before anything below feeds it.
    this.notifier.restore();
    // Lane B's live events and their availability (none at start; an app's attachment, or P5 O3-D's permanent link), for
    // the subscriptions; its events and each engine-host link, for notify's counts.
    this.#unseam.push(
      services.onEvent((owner, message) => {
        this.#artifactEvent(owner, message); // P5 O7 M5a: a relink, or a linked session's new placement, first
        this.planeB.event(owner, message);
        this.planeFeeds.event(owner, message);
        this.sheetCards.event(owner, message); // C6.3: a sheet's announcement, or a hint that a binding moved
        this.sheetCount?.event(owner, message); // C6.3 (§Q5): the same, for the count
        if (owner === 'machine' && message.name === 'sheet.changed') this.#sheetKeeper(message.payload); // C8 (N21)
        this.calls.event(owner, message); // P5 O7 M6: a record moved under an `each-session` call in flight
        // U9: a lane B session's listing follows its record (archived, its title)
        if (owner === 'engine-host' && message.name === 'session.status') this.rl10.members.engineStatus((message.payload as { status?: unknown })?.status);
        if (owner === 'machine' && message.name === 'session.changed') {
          const record = (message.payload as { record?: unknown } | null)?.record;
          void this.rl10.members.recordChanged(record);
          this.#question?.sessionChanged(record); // H8: whether a sheet's session is archived
        }
        if (owner === 'machine' && message.name === 'session.removed') {
          const id = (message.payload as { appSessionId?: unknown } | null)?.appSessionId;
          if (typeof id === 'string') void this.rl10.members.recordRemoved(id);
        }
        // ticket 851 (R4-6): a prestart's pin hidden, committed or ended: its sminos member held, processed or dropped
        if (owner === 'engine-host' && message.name === 'engine.prestart') this.rl10.members.prestart(message.payload).catch((error: unknown) => log(`endpoint: a prestart's word was not taken: ${(error as Error).message}`));
        // ticket 851 (M4's review, finding 1): the engine host's start-up adoptions ended: the pins its hidden set left out settle
        if (owner === 'engine-host' && message.name === 'host.supervisorStatus') this.rl10.members.hostStatus(message.payload).catch((error: unknown) => log(`endpoint: the prestart pins left out were not settled: ${(error as Error).message}`));
        this.sessionSafe?.event(owner, message); // P5 O7 M5a2: a record moved under an artifact answer being told
        this.laneB.event(owner, message);
        this.streams.event(owner, message);
      }),
      // P5 O7 M3: a pty's output, for the terminal streams reading it; P5 O7 M5b: a document channel's frames and its end,
      // for the document stream on it (the endpoint's range carries nothing else).
      services.onFrame((frame) => (frame.owner === 'pty-host' ? this.streams.frame(frame) : this.streams.documentFrame(frame.channel, frame.bytes))),
      services.documents.onClosed((channel, reason) => this.streams.documentClosed(channel, reason)),
      services.onAttachment((attached) => this.planeB.attachment(attached)),
      // the project registry: the index's declared rows moved (a row, a statement, the index loaded)
      this.#options.projectsSource?.onChange(() => this.registry.own.kick()) ?? (() => {}),
      services.onUpstream((link) => {
        this.#engineLinked = link.connected;
        this.channels.refreshOffers();
        this.planeFeeds.standingsMoved();
        if (link.connected) this.ledgerNames.relinked(); // RW6: another process may have begun another ledger; RW11 H5: and the last one's closed ledger stands until this one said that its own is open
        if (!link.connected) {
          this.planeB.unlinked(); // RW4
          this.rl10.members.hostLinkLost(); // ticket 851 (the prestart panel, scalpel-5#1): a settlement begun on it decides nothing more
          return this.assetHolds.upstreamLost(); // P5 O7 M5c round 3: the host released its connection's holds
        }

        this.laneB.restate();
        this.rl10.members.restatePrestarts().catch((error: unknown) => log(`endpoint: the hidden prestarts were not restated: ${(error as Error).message}`)); // ticket 851 (R4-6): the hidden set, whole, at each link
        this.planeB.relinked(); // P5 O3-D D41: each streaming of the link, every subscription catches up from its cursor
      }),
    );
    this.says.begin();
    if (state.refusing !== null) return;
    // A provisioning interrupted mid-set (O14 M1) is whole again before anything below reads the directory.
    await completeProvisioning(state, org, log, () => this.rl10.forgetRecords());
    // So is a machine changing over to the key of an attempt that was listed (RW11 H3).
    await this.#attempt.restore();
    // FV2: Fleet View's reader hears sminos's link from its first telling, so before RL10 can serve
    this.#fleet?.start();
    this.#tasks?.start(); // H3: the board's kind hears sminos's link from its first telling too
    this.#message?.start(); // H5 (MS2): a kind that is off empties its journal, on a state that opened unrefused
    if (this.store !== null) this.#unseam.push(this.rl10.members.onSeen((what) => what === 'done' && this.store?.sminosLinked())); // H8: after the kinds have heard it
    this.#unseam.push(this.rl10.members.onSeen((what) => void (what === 'done' && (this.#restated = true))));
    // C6.3 (the branch review): the hand-off mark read and placed against the index now, a trusted transition, so no
    // decision's read of a record starts a read of the spine or a write of the mark
    this.rl10.members.startMarks();
    this.own.open();
    this.ledgerNames.heard('endpoint', this.own.ledgerName); // RW6
    if (state.machineKey !== null) {
      try {
        this.#key = await importSigningKey(state.machineKey.jwk);
      } catch (error) {
        log(`endpoint: refusing its state: the machine key in ${services.machine.stateDir} does not import: ${(error as Error).message}`); // no `import (` in a string: the bundle guard reads one as a dynamic import
        this.links.refusing = 'state-malformed';
        return;
      }
    }
    if (org.ready) {
      this.#headHash = await stateHash(org.head().state);
      // The ledger is re-read against a new head after the head is on disk; a crash between the two left it unread.
      this.#endRevokedGrants(org.head().state, log);
      // So is legacy.json, which follows the head's retirement of the DX1 key.
      this.#followLegacy(org.head().state, false, log);
    }
    // The standing is judged from what is on disk before anything is admitted: the marker a crash left may be stale.
    await this.#judge();
    const env = this.#options.env ?? process.env;
    if (services.machine.kind === 'unit' || env.MAWS_ENDPOINT_DIRECT === '1') this.#direct = this.#listener(env);
    if (state.enrolled) this.#keepSynced();
    this.#attempt.start();
    // the hosted store: the kinds' watches and the slow pass, once the directory is whole; nothing is called before a
    // `store-ask` names a link
    if (this.store !== null) {
      this.#unseam.push(this.policy.onChange(() => this.store?.policyChanged()));
      this.store.start();
    }
    this.#ensureLink();
    this.registry.statementsMoved();
    this.registry.adopted(); // the held records read from the file count once verified again (M9's review 1, F4)
    this.#reach?.start(); // C6.4 (R6): judged now, then every beat
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#attempt?.stop();
    this.#reach?.stop(); // C6.4 (R6): the registration withdrawn first, before anything it describes ends
    this.#retries.clear();
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    // No action more; those in flight record their results first (up to 2 s), then the subscriptions and channels close.
    await this.actions.stop();
    this.peerRpc.stop();
    this.subscriptions.stop();
    this.says.stop();
    this.ledgerNames.stop();
    this.sheetCount?.stop(); // C6.3: the watch outside the spine stops with it
    this.rl10.members.stopMarks();
    this.streams.stop();
    this.forwards.stop();
    this.leases.stop(); // P5 O7 M5c
    this.assetHolds.stop(); // P5 O7 M5c round 3: every snapshot hold released on the engine host
    for (const off of this.#unseam.splice(0)) off();
    // Each channel's sealed `restart` goes out before the carriers end: the hub link and the listener close after.
    await this.channels.closeAll('restart');
    await this.#direct?.stop();
    this.links.listener = { bound: false };
    this.rl10.members.stop();
    await this.rl10.unserve();
    await this.hub.stop();
    this.rl10.cache.stop();
    await this.store?.stop();
    this.#fleet?.stop();
    this.#tasks?.stop();
    this.#message?.stop(); // H5: the journal's own pruning
    this.registry.stop();
  }

  /** The direct listener, when this daemon binds one (a suite reads its addresses again through it). */
  get direct(): DirectListener | null {
    return this.#direct;
  }

  status(): EndpointStatus {
    this.links.rl10 = { connected: this.rl10.connected };
    const stopped = this.hub.stopped;
    const links = this.links.refusing === undefined && stopped !== null ? { ...this.links, refusing: stopped } : this.links;
    return endpointStatus(this.#state, this.#headHash, links, { endpoint: this.own.closed, engineHost: this.#engineHostLedger?.closed ?? null });
  }

  async historyEnded(conversation: string): Promise<boolean> {
    const held = await this.rl10.ownership(conversation);
    return !!held?.current() && (held.statement.standing === 'never' || held.statement.standing === 'ended');
  }

  /**
   * Where the hosted page shows what this machine keeps of `kind` on the hub: the site's host and the ref its addresses
   * name the machine by; null where it shows on none (`StoreEngine.site`). What `mawsd`'s registrations name.
   */
  hostedPage(kind: 'task' | 'question'): HostedPage | null {
    const site = this.store?.site(kind) ?? null;
    return site === null || this.#services === null ? null : { site, ref: this.#services.machine.ref };
  }

  /** The enrollment held (`machine.identity`'s project id, P5 O3-D D38); null while unenrolled, a pending provisioning and a machine the org removed (RW11 H3) included. */
  enrollment(): EnrollmentState | null {
    return this.#state?.enrolled && this.#state.removed === null ? current(this.#state) : null;
  }

  cli(command: string, args: readonly string[], secret?: string): Promise<{ code: number; out: string }> {
    return runCli(this, command, args, secret);
  }

  /** The started module's parts, for its commands; null before `start`. */
  get parts(): { services: EndpointServices; state: EndpointState; org: EndpointOrg } | null {
    if (this.#services === null || this.#state === null || this.#org === null) return null;
    return { services: this.#services, state: this.#state, org: this.#org };
  }

  get key(): SigningKey | null {
    return this.#key;
  }

  /** The context an enrollment runs in; after one, the module keeps the org state synced. */
  enrollContext(): EnrollContext {
    const parts = this.parts;
    if (parts === null) throw new Error('the endpoint has not started');
    return {
      state: parts.state,
      org: parts.org,
      attempt: this.#attempt as HeldAttempt,
      ref: parts.services.machine.ref,
      deps: this.deps,
      log: (line) => parts.services.log(line),
      lifecycle: (run) => this.#serialLifecycle(run),
      recordsMoved: () => {
        this.rl10.forgetRecords();
        parts.services.log('endpoint: RL10\'s kept signatures and replay index were another authority\'s: moved aside');
      },
      keyChanged: (key) => {
        this.#key = key;
        // The new key speaks for the machine once it is judged to; the channels the old key authenticated end, their
        // devices meeting the new key once the head lists it.
        this.#judgments++;
        this.#speaks = false;
        this.#syncRl10();
        this.peerRpc.closeAll('removed');
        this.channels.keyReplaced(key.pub);
        void this.#judge();
        // New credentials: the link under the old ones ends, and a stop it came to is cleared; it opens again once the
        // new key is listed. The hosted store's link ends with it, and nothing of the enrollment before is held.
        this.store?.enrollmentChanged();
        this.#fleet?.enrollmentChanged();
        this.#tasks?.enrollmentChanged();
        this.#message?.enrollmentChanged(); // H5: the journal held is the enrollment before's
        this.#inbox?.files.enrollmentChanged(); // and the files sent from messages
        void this.hub.stop();
        this.hub.reset();
        this.links.hub = { connected: false };
        this.#reach?.judge(); // C6.4 (R6): the old key's link and standing are gone
        this.#keepSynced();
        this.registry.statementsMoved();
      },
    };
  }

  /** Delegated enrollment (O14 M1's `provision` with no wait): `org-listed` once the certificate is live. */
  async enrollDelegated(input: DelegatedInput): Promise<EnrollmentState> {
    return (await provisionInto(this.enrollContext(), { ...input, waitMs: 0 })).result;
  }

  /**
   * `mawsd endpoint unenroll` (O14 M1): the endpoint taken back to `enrollment: none` on this machine alone, whatever the
   * hub knows. The state directory's private keys are destroyed and the rest moved aside first (`EndpointState.unenroll`,
   * in the org view's queue so no adoption in flight writes after it), so nothing judged meanwhile can serve again; then
   * RL10 is unserved (`rl10.json` and the socket gone, so sminos sees no endpoint), every channel closes `removed`, and
   * the hub link and the direct listener stop. The profile's `machine.json` is kept: a later enrollment takes a new key
   * under the same ref.
   */
  unenroll(): Promise<{ aside: string; keyIds: string[] }> {
    return this.#serialLifecycle(() => this.#unenroll());
  }

  /** `mawsd endpoint retire` (O14 M1, retire.ts), after any change of the enrollment begun; its own unenroll runs inside it. */
  retire(input: { notAfter?: string }): Promise<Retired> {
    return this.#serialLifecycle(() => retireInto(this.enrollContext(), () => this.#unenroll(), input));
  }

  #serialLifecycle<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#lifecycle.then(run);
    this.#lifecycle = next.catch(() => {});
    return next;
  }

  async #unenroll(): Promise<{ aside: string; keyIds: string[] }> {
    const parts = this.parts;
    if (parts === null) throw new Error('the endpoint has not started');
    const leftAttempt = this.#attempt?.leaving();
    const result = await parts.org.exclusive(() => parts.state.unenroll(this.deps.now()));
    leftAttempt?.(); // RW11 H3: its key is destroyed with the rest; the hub hears that nobody waits
    // C6.3 (§Q5): the count ends with the enrollment: its watch stops (nothing more is written of it), and the notifier
    // reads the state as it is now (its files moved aside: nothing told, nothing kept), so a new enrollment counts anew
    this.sheetCount?.stop();
    this.notifier.restore();
    this.store?.enrollmentChanged(); // the hosted store: its files moved aside with the rest, nothing of them held
    this.#fleet?.enrollmentChanged();
    this.#tasks?.enrollmentChanged();
    this.#message?.enrollmentChanged(); // H5: the journal was destroyed with the enrollment (M2)
    this.#inbox?.files.enrollmentChanged(); // and the files sent from messages
    this.#judgments++;
    this.#speaks = false;
    this.#key = null;
    this.#headHash = null;
    this.#reach?.judge(); // C6.4 (R6): the enrolment is gone in this step, before its link is closed
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    this.peerRpc.closeAll('removed');
    await this.rl10.unserve();
    await this.channels.closeAll('removed');
    await this.#direct?.stop();
    this.#directStarted = false;
    this.links.listener = { bound: false };
    await this.hub.stop();
    this.hub.reset();
    this.links.hub = { connected: false };
    parts.services.log(`endpoint: unenrolled; ${result.keyIds.length} private key(s) destroyed, the rest of the state moved aside to ${result.aside}`);
    this.registry.statementsMoved();
    return result;
  }

  /** Reads the hub's org state now (one at a time); a failure is logged and waits for the next. */
  syncNow(): Promise<SyncRead | undefined> {
    const parts = this.parts;
    if (parts === null || !parts.state.enrolled || this.#stopped) return Promise.resolve(undefined);
    if (this.#syncing !== null) return this.#syncing;
    const release = parts.services.hold('the hub sync'); // P5 Decision Log 273: work to the daemon, which collects over none
    this.#syncing = syncAndPromote(this.enrollContext()).finally(() => {
      release();
      this.#syncing = null;
      // Judged again after every read: a delegation that expired since the last change is noticed here.
      void this.#judge();
      this.#ensureLink();
      void this.#sayRemoved();
    });
    return this.#syncing;
  }

  /** RW11 H3: the hub told that the machine has its removal on disk, which ends its credential there; again after each read until it heard. */
  async #sayRemoved(): Promise<void> {
    const state = this.#state;
    const [removed, enrollment] = [state?.removed ?? null, state?.enrollment ?? null];
    if (state === null || removed === null || enrollment === null || removed.told || this.#stopped) return;
    try {
      const response = await hubRequest(this.deps, enrollment.hub, MACHINE_DEPARTURE_PATH, { credentials: enrollment.credentials, method: 'DELETE' });
      await response.body?.cancel();
      // A refusal says the same: the credential is over (an older hub's was with the row), or was never a removed machine's.
      if (response.status === 200 || response.status === 401 || response.status === 403) if (state.removed?.enrollment === removed.enrollment) state.setRemoved({ ...removed, told: true });
    } catch {
      // asked again after the next read
    }
  }

  /** A read of the hub's org state that begins after this call (`#syncAfter`): `mawsd endpoint sync`'s (P5 O7 M10). */
  syncAfter(): Promise<SyncRead | undefined> {
    return this.#syncAfter();
  }

  /** P5 O8 M4b: `endpoint.grants` for `reader`, judged as its answer goes (grants.ts' `grantsAnswer`). */
  #grants(reader: GrantsReader): Promise<() => GrantsResult> {
    return grantsAnswer(() => this.#grantsRead(), () => this.#state?.ledger ?? null, reader, (line) => this.#services?.log(line));
  }

  /** The machine's owners under the head held now, with that head (null: none held). */
  #grantsRead(): GrantsRead {
    const org = this.#org;
    return { head: org?.ready ? org.head().state : null, ...this.#ownersRead() };
  }

  /** P5 O8 M6a: the machine's owners under the head held now, and whether that head and its certificates still stand. */
  #ownersRead(): OwnersRead {
    const org = this.#org;
    const head = org?.ready ? org.head() : null;
    const certificates = org?.ready ? org.certificates() : null;
    return { owners: this.#machineOwners(), stands: () => (org?.ready ? org.head() : null) === head && (org?.ready ? org.certificates() : null) === certificates && this.#org === org };
  }

  /** The machine's owners as member ids, as the head and certificates give them now; none before the endpoint starts. */
  #machineOwners(): Promise<string[]> {
    const org = this.#org;
    if (!org?.ready || this.#services === null) return Promise.resolve([]);
    return machineOwnerMembers(org.head().state, org.certificates(), this.#services.machine.ref, new Date(this.deps.now()));
  }

  /**
   * A read that begins after this call, for RL10's held events (`Rl10Context.behind`): one in flight may have begun
   * before the certificate they wait on was stored, so another follows it. Asks while it waits share that one.
   */
  #syncAfter(): Promise<SyncRead | undefined> {
    const syncing = this.#syncing;
    if (syncing === null) return this.syncNow();
    const read = () => this.syncNow();
    return syncing.then(read, read);
  }

  /**
   * A `state {version}` notice: a read that begins after it (`#syncAfter`), then reads until the head reaches `version`.
   * A read in flight may have begun before the hub's head moved, and a notice at the head's own version (the hub's
   * sibling of a state an admin delivered straight to the machine: a fork, or a recovered line's first state) leaves the
   * head short of nothing, so only a read begun after the notice sees what it announces. A head still short of it after
   * that, the read having failed or served less, is read again on the link's backoff
   * (`#retries`, key `sync`), toward the highest version announced, until the head reaches it or the link ends; the next
   * welcome reads anyway, and the periodic read stays the backstop. A revocation is a new version, so this is how one
   * reaches the endpoint when its first read fails. Notices are unsigned: one the hub can't serve costs a read per step
   * of the backoff while the link lasts, and holds nothing back.
   */
  async #syncTo(version: number): Promise<void> {
    this.#target = Math.max(this.#target, version);
    await this.#syncAfter();
    if (this.#short()) await this.syncNow();
    this.#chase();
  }

  /** Whether the head is short of the version a notice announced. */
  #short(): boolean {
    const org = this.#org;
    return this.#target > 0 && (org?.ready !== true || org.head().state.version < this.#target);
  }

  /**
   * The `sync` retry waiting while the head is short of the target and the endpoint runs enrolled; settled otherwise.
   * Whatever adoption reaches the target settles it (`#adopted`): an admin's delivery or a channel's catch-up as well.
   */
  #chase(): void {
    if (!this.#short() || this.#stopped || this.#state?.enrolled !== true) {
      this.#target = 0;
      this.#retries.settle('sync');
      return;
    }
    const again = () => this.#chase();
    this.#retries.retry('sync', () => (this.#short() ? void this.syncNow().then(again, again) : again()));
  }

  /**
   * A record the hub refused for now (`503`: the Registry busy or unreachable behind an open RL1) is tried again with
   * the backoff while the connection lasts; any other refusal is the hub's verdict on the record, and stands.
   */
  #refused(refusal: Rl1Refusal): void {
    if (refusal.status !== 503 || this.#stopped) return;
    const { session, revision } = refusal;
    if (refusal.frame === 'listing' && typeof session === 'string' && typeof revision === 'number') {
      this.#retries.retry(`listing ${session} ${revision}`, () => void this.listings.resend(session, revision));
    } else if (refusal.frame === 'endpoint') this.#retries.retry('endpoint', () => void this.endpointRecords.issue());
    else if (refusal.frame === 'projects') this.#retries.retry('projects', () => void this.registry.own.resend());
  }

  /** Opens the hub link when the machine is listed and nothing stops it, and the direct listener once it can serve. */
  #ensureLink(): void {
    if (this.#stopped) return;
    const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
    if (enrollment?.state === 'org-listed' && this.#key !== null && this.#state?.refusing === null && this.links.refusing === undefined) {
      this.hub.start();
      this.sheetCount?.start(); // C6.3 (§Q5): sheets are counted, and watched outside the spine, while the machine can tell its hub
    }
    if (this.#direct !== null && !this.#directStarted && this.#identity() !== null) {
      this.#directStarted = true;
      void this.#direct.start();
    }
  }

  /** The machine as RL2's `h2` signs it, while it serves channels: it speaks for its ref, its state sound. */
  #identity(): MachineIdentity | null {
    if (this.#stopped || this.#services === null || this.#key === null || !this.#speaks || this.#state?.refusing !== null || this.#org?.ready !== true) return null;
    return { ref: this.#services.machine.ref, key: this.#key, build: this.#options.build ?? 'unknown', capabilities: ENDPOINT_CAPABILITIES.filter((c) => !this.#withheld.has(c) && this.#lists(c)) };
  }

  /** Why no act is taken from anyone now, or null. */
  #closedToActs(): 'read-only' | 'state-too-old' | null {
    return this.#org?.ready && this.#org.actionsRefusal() !== null ? 'state-too-old' : this.policy.current().read_only ? 'read-only' : null;
  }

  /** Whether a capability that turns on this daemon's settings holds now; every other one does. */
  #lists(capability: (typeof ENDPOINT_CAPABILITIES)[number]): boolean {
    if (capability === 'rl2.delete-conversation') return this.#services?.engineHostOffers(ENGINE_DELETE_CAPABILITY) === true;
    if (capability === 'rl2.run-acts') return this.#services?.engineHostOffers(ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY) === true; // RW10 G10: an earlier host would drop a plan's mode
    if (capability === MACHINE_CUSTOMIZED_CAPABILITY) return this.#services?.engineHostOffers(ENGINE_LOOK_CAPABILITY) === true;
    if (capability === MACHINE_CONNECTORS_CAPABILITY) return this.#services?.engineHostOffers(ENGINE_CUSTOMIZE_CONNECTORS_CAPABILITY) === true;
    if (capability === MACHINE_SETTINGS_CAPABILITY) return this.#services?.engineHostOffers(ENGINE_CUSTOMIZE_CAPABILITY) === true && this.#services.engineHostOffers(ENGINE_CUSTOMIZE_FILES_CAPABILITY) && this.#services.engineHostOffers(ENGINE_CUSTOMIZE_SETTINGS_CAPABILITY);
    if (capability === MACHINE_CUSTOMIZE_FILES_CAPABILITY) return this.#services?.engineHostOffers(ENGINE_CUSTOMIZE_CAPABILITY) === true && this.#services.engineHostOffers(ENGINE_CUSTOMIZE_FILES_CAPABILITY);
    if (capability === 'rl2.spaces') return this.#services?.engineHostOffers(ENGINE_SPACES_CAPABILITY) === true;
    if (capability === MACHINE_CUSTOMIZE_CAPABILITY) return this.#services?.engineHostOffers(ENGINE_CUSTOMIZE_CAPABILITY) === true;
    if (capability === 'rl2.dynamic-sign-in') return this.#services?.engineHostOffers(ENGINE_PINNED_SIGN_IN_CAPABILITY) === true;
    if (capability === 'rl2.results') return this.#services?.engineHostOffers(ENGINE_RESULTS_CAPABILITY) === true;
    if (capability === 'rl2.places.ended') return this.#services?.engineHostOffers(ENGINE_PLACES_ENDED_CAPABILITY) === true;
    if (capability === 'rl2.places.find') return this.#services?.engineHostOffers(ENGINE_PLACES_FIND_CAPABILITY) === true;
    if (capability === 'rl2.places') return this.#services?.engineHostOffers(ENGINE_PLACES_CAPABILITY) === true; // for the channel's whole life: a parked host is no older one
    if (capability === 'rl2.sheet-pictures') return !this.#withheld.has('rl2.sheet') && !this.#withheld.has('rl2.paced');
    if (capability === FIRST_ANSWER_CAPABILITY) return this.#services?.engineHostOffers(ENGINE_FIRST_ANSWER_CAPABILITY) === true; // RW10 G13: as `rl2.places`; what an older host met there can't give, the stream asks as before
    if (capability === 'rl2.sheet-cards') return this.sheetCardsOffered();
    if (capability === 'rl2.store-task') return this.#tasks?.sends() ?? false; // H8 (T1): the kinds this machine sends
    if (capability === 'rl2.store-question') return this.#options.question?.on ?? false;
    return true;
  }

  #listener(env: Record<string, string | undefined>): DirectListener {
    const log = (line: string) => this.#services?.log(line);
    const { port, ignored } = directPort(env);
    if (ignored !== undefined) log(`endpoint: MAWS_ENDPOINT_PORT names no port (${ignored.slice(0, 32)}); the direct listener takes ${port}`);
    const seams = this.#options.direct ?? {};
    return new DirectListener({
      port,
      interfaces: seams.interfaces ?? networkInterfaces,
      listen: seams.listen,
      limits: seams.limits,
      rescanMs: seams.rescanMs,
      now: this.deps.now,
      log,
      connection: (io) => void this.channels.accept('direct', io, { deadlineMs: DIRECT_HANDSHAKE_MS }),
      addresses: (urls) => {
        this.links.listener = { bound: urls.length > 0 };
        void this.endpointRecords.setAddresses(urls);
      },
    });
  }

  /**
   * RW11 H5: what an engine host's answer says of its ledger: why it is closed, kept with the process that said so. That
   * ends as the ledger itself answers in another process: a closed one doesn't open again in the one it closed in, and an
   * act refused before the ledger was asked says nothing of it.
   */
  #engineLedger(answer: unknown): void {
    const was = this.#engineHostLedger;
    const closed = closedLedgerOf(answer);
    const now = this.#engineHostNow();
    if (closed !== null) this.#engineHostLedger = { closed, by: now };
    else if (was === null || !ledgerAnswered(answer) || (was.by !== null && (now === null || now === was.by))) return;
    else this.#engineHostLedger = null;
    if ((was !== null) !== (closed !== null)) this.says.moved(); // RW11 H1
  }

  #engineHostNow(): string | null {
    const stands = this.#services?.renew?.stands('chats');
    return stands?.is === 'runs' ? stands.id : null;
  }

  /** The member's grades on this machine: all three for an owner, else what a grant in force gives. */
  #rights(member: string): Promise<Right[]> {
    const org = this.#org;
    if (this.#state === null || this.#services === null || !org?.ready) return Promise.resolve([]);
    return machineRights(this.#state, org.head().state, org.certificates(), this.#services.machine.ref, member, new Date(this.deps.now()));
  }

  /** `endpoint.grant`'s effect: the grant kept by the ledger's rule, and the devices told their new grades. */
  async #grant(value: unknown): Promise<EffectResult> {
    const parts = this.parts;
    if (parts === null) return { ok: false, error: { code: 'unavailable' } };
    const result = await acceptGrant(parts.state, parts.org, parts.services.machine.ref, value, new Date(this.deps.now()));
    if (!result.ok) return { ok: false, error: { code: result.reason } };
    this.channels.refreshCaps();
    const g = result.grant.body;
    return { ok: true, value: { member: g.member, version: g.version, rights: g.rights } };
  }

  /**
   * `endpoint.state`'s effect: an admin's delivered state adopted as any delivery is, answered once the new head is on
   * disk; a delivery whose newest state is the head already held is done too.
   */
  async #deliver(states: unknown, transitions: unknown): Promise<EffectResult> {
    const org = this.#org;
    if (org === null || !org.ready) return { ok: false, error: { code: 'unavailable' } };
    const result = await org.adopt(states, transitions ?? []);
    const head = org.head().state;
    if (result.adopted > 0) return { ok: true, value: { version: head.version, ...(result.rewound ? { rewound: true } : {}) } };
    const held = Array.isArray(states) ? (states as SignedOrgState[]).find((s) => s?.state?.version === head.version) : undefined;
    if (held !== undefined && (await stateHash(held.state)) === (await stateHash(head))) return { ok: true, value: { version: head.version } };
    return { ok: false, error: { code: result.refused ?? 'not-newer' } };
  }

  /**
   * C6.4 (R6): the cards registration's condition, read in one step: started and not stopped, `org-listed`, an `h2` signed
   * now lists `rl2.sheet-cards`, the hub link welcomed and the web origin known. Then the origin, the ref and the projects
   * the hub link relays (`HubLink.relayedProjects`, the map `Listings.qualifies` asks through `relays`); else null.
   */
  #reachNow(): { origin: string; ref: string; relayed: readonly string[] } | null {
    const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
    if (this.#stopped || enrollment?.state !== 'org-listed' || !this.links.hub.connected) return null;
    const identity = this.#identity();
    const origin = this.#webOrigin();
    if (identity === null || !identity.capabilities.includes('rl2.sheet-cards') || origin === null) return null;
    return { origin, ref: identity.ref, relayed: this.hub.relayedProjects() };
  }

  /** The origin a web-cards device's code is served from, which its assertions name: the hub's (RL §5.10). */
  #webOrigin(): string | null {
    const hub = this.#state?.enrolled ? this.#state.enrollment?.hub : undefined;
    if (hub === undefined) return null;
    try {
      return new URL(hub).origin;
    } catch {
      return null;
    }
  }

  #keepSynced(): void {
    if (this.#timer !== null || this.#stopped) return;
    this.#timer = setInterval(() => void this.syncNow(), SYNC_EVERY_MS);
    this.#timer.unref?.();
    void this.syncNow();
  }

  /**
   * P5 O7 M5a: what the machine says that changes an artifact's placement: its relink (`artifacts.changed {linked}`), or
   * a session's record in the spine's index (its engine session, or its first one).
   */
  #artifactEvent(owner: string, message: { name: string; payload: unknown }): void {
    const payload = message.payload as { artifactId?: unknown; change?: unknown; record?: { appId?: unknown } } | null;
    // Every change but a write's (`updated`, which moves neither the artifact's existence nor its links: a write that
    // links its session says `linked` too) changes what `library.entry` answers: a relink, a delete, a create.
    if (owner === 'engine-host' && message.name === 'artifacts.changed' && payload?.change !== 'updated' && typeof payload?.artifactId === 'string') {
      this.artifactRanks.drop(payload.artifactId);
      this.streams.accessMoved(); // P5 O7 M5b: a read stream on it decided again, its placement read afresh
    }
    if (owner === 'machine' && message.name === 'session.changed' && typeof payload?.record?.appId === 'string') {
      this.artifactRanks.dropSession(payload.record.appId);
      this.streams.accessMoved();
    }
  }

  /** A new head is on disk: end what it took away. Channels, listings and RL10 (M3–M6) subscribe beside this. */
  #adopted(change: OrgChange): void {
    const parts = this.parts;
    if (parts === null) return;
    this.artifactRanks.clear(); // P5 O7 M5a: before anything re-checks under the new head
    // RW11 H3: a head that lists the key of the attempt held is taken with it, before it is judged by the key it retires.
    this.#attempt?.adopted(change.head);
    // Removal closes at once, before anything else hears of the new head (M4): the machine's own standing first, then
    // each device's.
    if (!this.#plainlyStands(change.head)) {
      this.#judgments++;
      this.#stand(false);
    }
    const { members, devices, keys } = change.removed;
    if (members.length + devices.length + keys.length > 0) {
      parts.services.log(`endpoint: org state ${change.head.state.version}${change.rewound ? ' (a recovery rewind)' : ''} removed ${members.length} member(s), ${devices.length} device(s), revoked ${keys.length} key(s)`);
    }
    this.#follow(change.head, change.previous === null);
  }

  /** What follows from the head now held, but for the machine's own standing; `first`: this enrollment's first. Again where a failed write cut it short (RW11 H3). */
  #follow(head: SignedOrgState, first: boolean): void {
    this.channels.adopted(head.state);
    this.peerRpc.adopted();
    // A notice's read chased no further than this head (`#chase`).
    if (this.#target > 0 && !this.#short()) this.#chase();
    const log = (line: string) => this.#services?.log(line);
    void stateHash(head.state).then((hash) => (this.#headHash = hash));
    this.#endRevokedGrants(head.state, log);
    this.#followLegacy(head.state, first, log);
    void this.#judge();
    // The machine's owners or the admins may have changed: `@machine` listings are re-issued.
    void this.listings.refresh();
    // sminos hears the head's revocation set and directory where they changed.
    void this.rl10.adopted();
    // The held projects records verified again under the new head, and the machine's own built again.
    this.registry.adopted();
    // Every subscription, and every resumable cursor, is authorized again under the new head (M8).
    this.subscriptions.recheck();
    // FV2: the machine's owners, which a session's `@machine` resolves to, may have moved
    this.#fleet?.headMoved();
    this.#tasks?.headMoved(); // H3: and the board's records are theirs
    this.#question?.headMoved(); // H4: likewise for whose a sheet is
    this.#closed?.headMoved();
    this.#message?.headMoved(); // H5: likewise for whose a stream is
    this.#inbox?.headMoved();
  }

  /**
   * What a new head plainly says of the machine's standing, with no signature to check: false when the key on disk is
   * revoked or retired, or the head lists the ref under another key or not at all (attended), or drops or lets expire
   * the certificate's delegation (delegated, RL §5.2). True here only means `#judge` decides.
   */
  #plainlyStands(head: SignedOrgState): boolean {
    const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
    const kid = this.#state?.machineKey?.keyId;
    if (enrollment === null || kid === undefined || this.#key === null) return false;
    const s = head.state;
    const pub = this.#key.pub;
    if (s.revoked.some((r) => r.keyId === kid) || s.retired.some((r) => r.keyId === kid)) return false;
    const cert = enrollment.cert?.body;
    if (cert === undefined) return s.machines.some((m) => m.ref === enrollment.ref && m.pub === pub);
    const delegation = s.delegations.find((d) => d.id === cert.delegation);
    return cert.pub === pub && delegation !== undefined && Date.parse(delegation.expires) > this.deps.now();
  }

  /**
   * Judges the machine's standing from the head, the certificate set and the key on disk (`speaksFor`, as a device judges
   * it) and takes the verdict, unless a later judgment began meanwhile (each change to those begins one).
   */

  /**
   * The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21): a keeper
   * change is a `sheet.changed` of the storage session whose summary names another keeper than the one before (a record
   * that names none is its storage session's). Every standing held on that sheet is judged again then, as at a change of
   * access: the feeds' and the cards' parts', each judging the keeper now.
   */
  #sheetKeeper(payload: unknown): void {
    if (typeof payload !== 'object' || payload === null) return;
    const { session, summary } = payload as { session?: unknown; summary?: unknown };
    if (typeof session !== 'string') return;
    if (typeof summary !== 'object' || summary === null) return void this.#sheetKeepers.delete(session);
    const named = (summary as { keeper?: unknown }).keeper;
    const keeper = typeof named === 'string' ? named : session;
    const was = this.#sheetKeepers.get(session);
    this.#sheetKeepers.set(session, keeper);
    if (was === undefined || was === keeper) return;
    this.planeFeeds.accessChanged();
    this.sheetCards.accessChanged();
  }
  async #judge(): Promise<void> {
    const n = ++this.#judgments;
    const state = this.#state;
    const org = this.#org;
    const enrollment = state?.enrolled ? state.enrollment : null;
    const kid = state?.machineKey?.keyId;
    const speaks = enrollment !== null && kid !== undefined && this.#key !== null && org?.ready === true && (await speaksFor(org.head(), org.certificates(), enrollment, kid, new Date(this.deps.now())));
    if (n === this.#judgments && !this.#stopped) this.#stand(speaks);
  }

  /**
   * Takes a verdict on the standing; the `org-listed` marker follows it. Losing it closes every channel `removed` and
   * admits none until a head and certificate set let the machine speak again.
   */
  #stand(speaks: boolean): void {
    const was = this.#speaks;
    this.#speaks = speaks;
    const state = this.#state;
    const enrollment = state?.enrolled ? state.enrollment : null;
    const version = this.#org?.ready ? this.#org.head().state.version : 0;
    if (state !== null && enrollment !== null && speaks && enrollment.state !== 'org-listed') {
      state.setEnrollment({ ...enrollment, state: 'org-listed' });
      this.#services?.log(`endpoint: ${enrollment.name} is listed in the org state at version ${version}`);
    }
    if (state !== null && enrollment !== null && !speaks && enrollment.state === 'org-listed') {
      state.setEnrollment({ ...enrollment, state: 'hub-confirmed' });
      this.#services?.log(`endpoint: the org state at version ${version} no longer lets ${enrollment.name} speak for its ref with its key; it serves no channel until it does again`);
    }
    if (speaks) this.#ensureLink();
    else if (was) {
      void this.channels.closeAll('removed');
      this.peerRpc.closeAll('removed');
    }
    this.#syncRl10();
    this.registry.statementsMoved();
    this.#reach?.judge(); // C6.4 (R6): the standing, and `org-listed` with it, may have moved
  }

  /**
   * RL10 served exactly while the machine speaks for its ref, is `org-listed`, its state sound, and the hub link has not
   * stopped for good on a verdict that the machine is no longer enrolled (`re-enroll`, `revoked`).
   */
  #syncRl10(): void {
    const enrollment = this.#state?.enrolled ? this.#state.enrollment : null;
    const stopped = this.hub.stopped;
    const serve = !this.#stopped && this.#speaks && enrollment?.state === 'org-listed' && this.#state?.refusing === null && stopped !== 're-enroll' && stopped !== 'revoked';
    if (serve && !this.rl10.serving) void this.rl10.serve();
    else if (!serve && this.rl10.serving) void this.rl10.unserve();
  }

  /**
   * `legacy.json` made the head's (O14 M5a; rl10/legacy.ts): a tombstone under its `legacyRetired`, the key again without
   * it. `first`: the head is this enrollment's first, under which a machine has no bytes to keep. RL10 hears of it with
   * the adoption (`rl10.adopted`), which judges the v1 events held for want of a key again.
   */
  #followLegacy(head: OrgState, first: boolean, log: (line: string) => void): void {
    const legacy = this.rl10.legacy;
    try {
      const was = legacy.retired;
      if (!legacy.follow(head, first) || legacy.retired === was) return;
      log(
        legacy.retired
          ? `endpoint: the org state at version ${head.version} retires the legacy org key: events go out v2-only, and v1 events come down unchecked`
          : `endpoint: the org state at version ${head.version} no longer retires the legacy org key${legacy.held ? ': it is in use again' : ''}`,
      );
    } catch (error) {
      log(`endpoint: legacy.json could not follow the org state at version ${head.version}: ${(error as Error).message}`);
    }
  }

  #endRevokedGrants(head: OrgState, log: (line: string) => void): void {
    const ended = dropRevokedGrants(this.#state!, head);
    if (ended.length > 0) log(`endpoint: ${ended.length} grant(s) ended with their signer's revoked key`);
  }
}
