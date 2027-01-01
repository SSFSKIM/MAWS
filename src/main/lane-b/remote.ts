// Remote lane B (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M2 and Interfaces §J, §K): a lane B
// session on another machine, driven from this app over that machine's RL2 link (O7's `RemoteLink`, reached only through
// `Machines.remote(ref)`). The renderer keeps the local driver's commands and events; only this adapter knows the wire,
// and it opens no channel (O7's boundary.test.ts): every byte goes through the link's `call`, `act` and `subscribe`.
// Mirrors O9's remote lane A (src/main/lane-a/remote.ts).
//
// The composition root wraps the router's `remote` option (`routeLaneB` around `routeLaneA`): a name `handles` takes, for
// a machine `Machines.remote` answers, comes here with its link; every other command takes the manager's path, where a
// `list`- or `view`-graded one goes as a call (`dispatchOverLink`), which is how the pane's reads reach the machine.
//
// - Subscriptions follow the tabs (./remote-interest.ts): while a tab holds a session's address, its fold
//   (./remote-session.ts) reads its record and streams it; ten seconds after the last tab closed it is let go. A link the
//   roster drops ends its sessions (`closed`).
// - Acts are built here from typed fields and sealed by the link, in two shapes. An engine-host act (a send, a steer, an
//   interrupt, an answer, the queue's and the chips') names the session and carries the context of the last status its
//   stream delivered (`{lane: 'B', launchId, engineSessionId}`), its args the command's input (bare ids: the renderer
//   lowered them); an answer carries DX6's request digest over the pending request read with `session.pendingRequest`. A
//   `machine` act (`session.acquire`) carries neither a session nor a context: the machine places it by its args. An
//   engine-host act on a session with no `ready` status (released, opening, or its launch `exited` with the row kept)
//   resumes it first (never a Stop, never an answer), `session.acquire` unless one is out, and is sealed with the first `ready`
//   status the resumed launch delivers. A Stop is sealed for the launch its window showed and, bound to its turn, goes only to
//   an endpoint that takes the binding (RW1: `stopContext`); an answer likewise for its request event. One whose launch is
//   `starting` or `initializing` waits for its `ready`. An act on a session no tab holds is refused `not-open`. Step-up is the link's `if-asked`. The Peers spec (§8, §9): a send's or a steer's `resume` is judged at that
//   resume, at the act's turn, and never crosses to the machine: `never` refuses it `not-running`, `standing` reads where the
//   thread stands first and refuses it ended or unread; a launch already on its way, or a resume another act has out, is
//   joined, since that starts nothing.
// - Sends (`session.send`, `session.steer`) go one at a time per session: the next act is made at the one before's
//   outcome or at the pending bound, at most `sendQueueMax` waiting; an interrupt or an answer never waits behind them.
// - The pending bound. Every act answers at its outcome (./remote-outcomes.ts), never earlier, or at `sendPendingMs` from
//   its turn at the latest (an upload has its channel-loss grace instead; an answer stays out to its outcome: the window bounds that wait itself, and
//   settles its card by the late one): an act the channel carried and whose answer was lost is queried by the link up to
//   RL4's horizon, so the renderer is answered `timeout` with the pending words, the act goes on querying and its late outcome
//   is logged. RW6: a send's and a Stop's pending answer names the act, and `outcome` gives its end to who asks by that
//   name, as it would have been answered (`answered`): what the window said meanwhile is corrected by it. An act never put on a channel is past the bound only until the link's own hold ends it (`refused
//   offline`: A4's "Not sent").
// - Substitutes for two reads the pane makes that no offer row carries: `attention.request` from `session.pendingRequest`;
//   `engine.models` (machine-wide, graded `spawn`) from `session.listModels` of a live session there, the one in the asked
//   directory first, else the built-in list.
// - `session.events`, offered as a call, read in pages the channel carries when one answer would be too large
//   (./remote-history.ts): the pane's hydration of a long launch, or one holding large inline images; from M4, within the
//   machine's byte budget when its endpoint listed `rl2.events-budget`. One refused `grade` while the session opens on the
//   machine is read again on the record read's steps (`refusedWhileOpening`).
// - P5 O7 M4: the checkout. Its writes (`files.write`, the scm acts) are `machine` acts like `session.acquire`, so the
//   editor saves to an idle session's checkout without resuming it; `files.upload` crosses in parts, one upload at a time
//   per session (./remote-upload.ts); `session.spawn` is a `machine` act on the machine itself that always takes step-up
//   (the sheet and Touch ID), answered at its outcome within its own bound from the moment it went out. The checkout's
//   changes arrive on the session's feed and its watches are kept and given back across a reconnect
//   (./remote-checkout.ts). Every read of the checkout (`git.*`, `files.*`, `scm.*` reads) takes the manager's path as a
//   call, carrying the session it was made from (`MainContext.session`, sent as `call.session`).
// - P5 O7 M3: terminals and forwarded ports. A terminal of a session on the machine is a shell of its pty host: its acts
//   and its byte stream (./remote-pty.ts), across the link's channels; `pty.hostState` of the machine is its link's. A
//   loopback port of the machine is forwarded to a listener on this Mac's (./remote-forward.ts, `remote.forward.open`
//   and `.close`, which main's handlers bring here), each connection a stream.
// - P5 O7 M6: each machine's attention, on one machine-wide feed per link (./remote-attention.ts), which the badge and
//   the notifier read beside this Mac's (`attention`).
// - P5 O7 M5a: another machine's artifacts (./remote-artifacts.ts): their reads as calls, their writes as engine-host acts
//   on no session (the third act shape), the id-to-machine table, the `session.capabilities` substitute, the machine's
//   `artifacts` feed, and `remote.openCopy` and Save As's bytes, which main's handlers bring here (`artifacts`). P5 O7 M5b:
//   a document's `artifacts.open`, bridged to the window that asked (`ctx.client`) over a `document` stream.
// - P5 O7 M5c: O4's surfaces (./remote-connectors.ts): a page's leases, on the channel whose reset was said and under the
//   device's window report per machine (./remote-windows.ts); Connect and Sign in with a listener for their consent's
//   redirect, and the client port's answers (./remote-port.ts); Send to on the machine.
// - P5 O7 M8 ("The sitting's failures"; Interfaces §U): the MAWS ask's answer, the side question's clear and Reload
//   plugins are engine-host acts (an answer never waits behind a send); the sign-in by a server's name (`connectors.signInServer`) a consent's `machine` act. An operation's receipt
//   (`{opId}`) is handed to the session's fold, which asks the machine for its completion at each opening until it comes
//   (./remote-session.ts). A task list's read names the session it is of (`fs.tasks`' `appSessionId`: the input's, the
//   page's, else the open session whose list it is). An unfollow goes for a named agent; the session-wide one, which the
//   machine would take as every client's, goes as one per agent this device follows there (its `fs.agentEvents` reads). A send's `uploads` go only to an
//   endpoint that lists `rl2.upload-blocks` (the act `requires` it, so a later channel's older peer refuses rather than
//   misreads it); to any other the message goes with its `@` mention alone, as before. The machine's refusal of a send's
//   uploads, `malformed` with no reason, is the attachment's words.
// - The UX wave (U9, docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §1, §3): archive,
//   unarchive (`session.update {patch: {archived: false}}`), rename and a dismissal are `machine` acts, taking back a
//   waiting message and a pane's answer engine-host acts (the answer never resumes a session), and the archived sessions'
//   read a call by name; each goes only to an endpoint that lists `rl2.session-acts` (REMOTE_NEEDS), and a refusal of an
//   act with words says UC-7.5's sentence (./remote-outcomes.ts' `refusalResult`). M2: a fork in place is a `machine` act
//   with step-up (signed before its first copy goes; unasked on a machine the member owns, ../device/step-up.ts), not
//   through the spawn table, so two forks from one tab are two forks; its answer comes once the fork is `launching` on
//   the machine, waited for within the fork's command budget past the pending bound.
// - RW4 (docs/doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md): the order in which a machine's sessions are asked
//   for at a new channel, and what is asked again and when, are its link's owner's (../machines/remote/owner.ts). A
//   session's newest history waits its turn there (at once for one on screen) and is read again while the link carries
//   and the read alone failed (`readHistory`); with the link down it answers at once, and the page reads at its return.
// - The three timing lines (./remote-timing.ts): a tab's open, here; a history read, ./remote-history.ts; New chat's
//   chooser, its two reads timed where the router routes them (`routeLaneB`).
// - The UX wave (U4b, docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, Interfaces C): sending a
//   waiting message now is an engine-host act behind `rl2.send-now`, never behind a send; it, taking a waiting message
//   back and a pane's answer act on a live launch alone and never resume a session; and a Send now the
//   endpoint accepted and an earlier engine host refused `unavailable` says so (`host-older`), apart from the endpoint's
//   own `unavailable`.
// - The UX wave (U5b-2, M8; docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md §D, decision 14): the
//   branch read, the commit read and the working-tree read (`GIT_READ_CALLS`) are the adapter's, not the manager's path,
//   where nothing reads REMOTE_NEEDS and the link holds a call made with no channel for the next one and resends one
//   whose channel ended. Each goes only on the channel whose capabilities were just read and list `rl2.git-reads`
//   (`oneChannel`), naming the session it is made for as the checkout's other reads do; while none are known it is
//   refused `host_unavailable`, and a channel that ends under it fails it, never carried to the next channel's peer.
// - The UX wave (U6f; docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §D): a file outside a
//   session's folders. A keyed read (`files.read` with `named`) and the four outside acts are handed, with their caller,
//   to ./remote-outside-files.ts, which alone decides when a request becomes an outside act; the copy route reads a
//   session's file through the same read.
// - RW10 G2 (docs/doperpowers/specs/2026-12-30-rw10-pressed-acts-report.md): what a press may start there and what it
//   belongs to. A send starts the session, as one operation (`wakingSend`); a setting only where it was pressed on that
//   conversation shown at rest; everything else is its launch's, starts nothing and reaches no successor (`engineAct`).
// - The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q3): a session's
//   sheet there, its names (`SHEET_OVER_LINK`) and the machine's `sheet` feed, ./remote-sheet.ts's, each asked only
//   on a channel whose endpoint lists `rl2.sheet`; `sheet.read` and `sheet.session` take the manager's
//   path, which refuses them before the link.
import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import type { MessageChannelMain } from 'electron';
import type { OpenAnswer } from '@shared/client/port';
import { OUTSIDE_ACTS } from '@shared/files/outside';
import { requestDigestOf } from '@shared/host/request-digest';
import { liveEventIdOf } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import { ipcError, type IpcErrorCode } from '@shared/ipc/errors';
import type { CommandInput, CommandName, CommandOutput, CommandResult, EventName, EventPayload, Shown } from '@shared/ipc/schema';
import { PROJECT_ACTS_CAPABILITY, REQUEST_BOUND_ANSWER_CAPABILITY, RESUME_REFUSED, SPECULATIVE_ACQUIRE_CAPABILITY, STALE_STOP, TURN_BOUND_STOP_CAPABILITY, type PresentedStop, type Resume } from '@shared/ipc/schema/session';
import { ENGINE_MODELS_CAPABILITY } from '@shared/ipc/schema/engine'; // the UX wave (obs 4)
import { isSpaceWrite } from '@shared/ipc/names/spaces';
import { failureWords, refusalReason, REMOTE_NEEDS, RUN_ACTS_CAPABILITY, COMPOSER_ACTS_CAPABILITY, ADD_DIRECTORY_CAPABILITY, WORKTREE_FORK_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { RequestAnswer } from '@shared/engine/answers';
import { managesSession, namesPlanMode } from '@shared/sessions/plan-next-mode'; // RW10 G10
import { validateCommandOutput } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { ENGINE_ADD_DIRECTORY_CAPABILITY, ENGINE_COMPOSER_ACTS_CAPABILITY } from '@shared/host/socket-protocol';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { isUndelivered, isWakingWhy, notPressedWords, PRESSED_WAKES_CAPABILITY, REWIND_ACTS, ENDED_SINCE, STARTED_AGAIN, undeliveredWhy, WENT_ON, WAKES_AT_REST, WAKING_SEND, wakingWords, type PressedOn } from '@shared/sessions/waking'; // RW10 G2
import { BUILTIN_MODELS } from '@shared/sessions/models';
import type { FilesUploadInput } from '@shared/ipc/schema/files';
import { REMOTE_UPLOAD_REFUSED_WORDS } from '@shared/ipc/schema/remote';
import { OPERATION_COMMANDS, type OperationCommand } from '@shared/engine/operations';
import { listenLoopback, type LocalListener } from '../forwards';
import type { MainContext, RemoteDispatch } from '../ipc/router';
import type { Attempt } from '../intents/book'; // RW6
import { GRACE_MS } from '@shared/intent/words'; // RW6
import type { RecordAct } from '../intents/ways'; // RW6
import type { LayoutFileStore } from '../layout/store';
import { budgetedMs } from '../machines/budgets'; // U9 (M2): a fork's answer within its command's budget
import { REMOTE_TIMING } from '../machines/remote/timing'; // the UX wave (U6f): the link's hold of a carried call
import { peerLists } from '../machines/remote/capabilities';
import { needsProjectActs } from '../machines/project-acts-peer';
import { isSpeculativeAcquire } from '../machines/speculative-acquire-peer'; // board 951
import { gradeOf } from '@shared/ipc/grades';
import { onThisChannel } from '../machines/remote/this-channel';
import { withOlderRows } from '../sessions/older-rows'; // RW10 G13
import { askOverLink, callOverLink, dispatchOverLink, inTurn, refusalError } from '../machines/remote/dispatch';
import { ANSWER_ACTS } from '../machines/remote/acts';
import type { ActHandle, ActOutcome, RemoteLink } from '../machines/remote/link';
import { ArtifactMachines } from '../artifacts/machines';
import type { ClientWindowShown } from '../client/window-shown';
import type { ClientRef } from '@shared/ipc/client';
import { DOCUMENT_OPEN_MS } from '../artifacts/remote-open';
import { createRemoteArtifacts, type RemoteArtifacts } from './remote-artifacts';
import { createRemoteAttention, type RemoteAttention } from './remote-attention';
import { createRemoteSummaries, type RemoteSummaries } from './remote-summaries'; // RW10 G3
import { closeLease, createRemoteConnectors, MACHINE_CALLS, reportWindow, type MachineActOptions } from './remote-connectors';
import { createRemotePort, type CallbackServer, type CallbackHandler, type RemotePortTiming } from './remote-port';
import { createRemoteWindows } from './remote-windows';
import { createRemoteCheckout, FEED_EVENTS, WATCH_COMMANDS, type RemoteCheckout, type RemoteCheckoutTiming } from './remote-checkout';
import { HISTORY_PAGE_BYTES, readEventsInPages } from './remote-history';
import { createRemoteInterest, shownSessions } from './remote-interest';
import { createRemoteTerminals, type RemoteTerminals } from './remote-terminal';
import { AWAY_MEANWHILE, awayMeanwhile, lostOutcome, outcomeAsResult, pendingResult, refusalResult, unconfirmedStop } from './remote-outcomes';
import { CONTENT_STEP } from '@shared/graph/light-event'; // RW5
import { basisOf } from '@shared/graph/opening-basis';
import { RemoteSession, type KeptApp, type ReadHistory, type RemoteSessionTiming } from './remote-session';
import type { KeptSessions } from '../sessions/kept'; // RW5
import { ownerOf } from '../machines/remote/owner';
import type { StatedSessions } from '../sessions/stated';
import { chooserTimings, openTiming, type ChooserRead, type OpenTiming } from './remote-timing';
import { createSpawnAttempts } from './remote-spawn';
import { readFileInPages, readInPages } from './remote-files-read';
import { createRemoteFolders } from './remote-folders';
import { createRemoteOutsideFiles } from './remote-outside-files';
import { createRemoteSheets, SHEET_OVER_LINK, type RemoteSheets } from './remote-sheet';
import { createRemoteForwards, REMOTE_FORWARDS_TIMING, type RemoteForwards, type RemoteForwardsTiming } from './remote-forward';
import { createRemotePty, PTY_NAMES, REMOTE_PTY_TIMING, type RemotePtyTiming } from './remote-pty';
import { saveAcross } from './remote-save';
import { previewHere, threadForThere } from './remote-side'; // RW10 G10
import { transferGrace } from '../machines/remote/send-parts';
import { uploadInParts } from './remote-upload';

export interface RemoteLaneBTiming extends RemoteSessionTiming, RemoteCheckoutTiming, RemotePtyTiming, RemoteForwardsTiming, Omit<RemotePortTiming, 'consentActMs'> {
  /** A closed tab's subscription outlives it this long. */
  unsubscribeLingerMs: number;
  /** An act answers the renderer by then: its outcome, or `timeout` with the pending words while it goes on querying. */
  sendPendingMs: number;
  /** Sends waiting behind the one in flight. */
  sendQueueMax: number;
  /**
   * The Peers spec (§9): the part of a send's bound kept for its resume (the acquisition and the launch's first `ready`)
   * once the thread's standing is read; a read not answered by then is taken as unread, so it refuses rather than hold
   * the queue past a bound it could no longer keep.
   */
  resumeReserveMs: number;
  /** P5 O7 M4: a spawn answers by then from the moment it went out (after the sheet): the machine's own bound on it and a margin. */
  spawnPendingMs: number;
  /** M4c fix wave 2: how long a spawn's outcome no caller waited for is kept for the tab that asked (remote-spawn.ts). */
  spawnKeptMs: number;
  /** P5 O7 M5b: a document's open answers `timeout` when no stream opened by then (../artifacts/remote-open.ts). */
  documentOpenMs: number;
  /**
   * The UX wave (U6f, M3's fix wave 2): how long the link holds a carried call with no budget of its own for its next
   * channel (the link's CALL_TIMEOUT_MS, which no build overrides): a keyed read whose channel ended under it waits that long.
   */
  carriedCallMs: number;
}

export const REMOTE_LANE_B_TIMING: RemoteLaneBTiming = {
  unsubscribeLingerMs: 10_000,
  recordRetryMs: [500, 1000, 2000, 4000],
  idleRetryMs: [1000, 30_000],
  // past the machine's park window (10 min by default) and its first tries: a try wakes a parked host (O5's audit)
  idleProbeMaxMs: 30 * 60_000,
  sendPendingMs: REMOTE_ACT_PENDING_MS, // shared with the renderer, whose waits are bounded above it
  sendQueueMax: 8,
  // the read before a remote resume (a listing of sminos, 11 to 32 s on M0's loaded Mac, and it can queue behind another)
  // gets nearly the whole minute; the resume takes what remains, under the send's own deadline as before the guard (the
  // fix check of round 2: a larger reserve refused sends that would have finished)
  resumeReserveMs: 5_000,
  batchMax: 500,
  // the machine's own bound on a spawn (`session.spawn`'s command budget, 200 s: the configure gate, a git call, the
  // launch watchdog and a margin; src/services/command-budgets.ts) and ten seconds for the round trip
  spawnPendingMs: 210_000,
  // a day: a tombstone is a few bytes, and one let go too soon could let the tab's next Send start a second session
  spawnKeptMs: 24 * 60 * 60_000,
  feedRetryMs: [1000, 30_000],
  documentOpenMs: DOCUMENT_OPEN_MS, // P5 O7 M5b: a page's bound
  carriedCallMs: REMOTE_TIMING.CALL_TIMEOUT_MS, // the UX wave (U6f)
  // P5 O7 M5c: a consent's listener from its act's acceptance, the machine's own bound on the flow and a round trip: a
  // Connect's owner action (OWNER_ACTION_DEADLINE_MS, 330 s, src/services/connectors/owner.ts: discovery, then the 120 s
  // callback wait from the flow's bind, which this side can't see), a sign-in's config and callback waits (CONFIG_MS and
  // CALLBACK_MS, 10 s and 5 min, src/services/connectors/sign-in.ts); remote-port.test.ts pins both against the services
  consentConnectMs: 330_000 + 1_000,
  consentSignInMs: 10_000 + 300_000 + 1_000,
  ...REMOTE_PTY_TIMING, // P5 O7 M3
  ...REMOTE_FORWARDS_TIMING,
};

export interface RemoteLaneBDeps {
  local: MachineRef;
  /** `main.tabs`: the addresses of RL2 machines are the interest. */
  layout: Pick<LayoutFileStore, 'get' | 'onChange'>;
  /** RW9 F6: the chats started on other machines whose first message is still to go; `refresh` reads them again. */
  starting?(): readonly string[];
  /** RW10 G10: the side threads drawn beside their chats (./replying.ts). */
  showing?(): readonly string[];
  /** RW10 G3: those a reply field is in (./replying.ts). */
  replying?(): readonly string[];
  /** Machines.remote. */
  remote(machine: MachineRef): RemoteLink | null;
  /** Machines.onRemote: a link closed ends its sessions. */
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  /** emitFrom. */
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  /**
   * The lane the org rows list a machine's session in, or null for one they don't (yet): a tab of a lane A session is
   * O9's adapter's and is never placed here. A session not listed is taken as lane B (a session this app just resumed or
   * spawned may be listed later). `refresh` reads the tabs again once the rows changed.
   */
  laneOf?(machine: MachineRef, session: string): 'A' | 'B' | null;
  /** Board #525: whether the org rows list the machine's session as another member's (not the signed-in member's). */
  othersOf?(machine: MachineRef, session: string): boolean;
  /** P5 O7 M3: a forwarded port's local listener; src/main/forwards.ts's by default. */
  listen?(onConnection: (socket: Socket) => void): Promise<LocalListener>;
  /** P5 O7 M5a: which machine an artifact is on, written here alone (a table of its own by default). */
  artifactMachines?: ArtifactMachines;
  /** P5 O7 M5a: shell.openPath, for `remote.openCopy`'s copy (none opens without it). */
  openPath?(path: string): Promise<string>;
  /** P5 O7 M5a: where open copies go (os.tmpdir() by default). */
  tempDir?(): string;
  /** P5 O7 M5a: MAWS_E2E and MAWS_E2E_OPEN_LOG, the e2e's open seam. */
  env?: NodeJS.ProcessEnv;
  /** P5 O7 M5b: `new MessageChannelMain()`, a remote document's port pair (none opens without it). */
  docChannel?(): Pick<MessageChannelMain, 'port1' | 'port2'>;
  /** P5 O7 M5c: main's own `emit` (to every window, as main's word), which `connectors.reset {machine}` goes through. */
  emitOwn?(name: 'connectors.reset', payload: EventPayload<'connectors.reset'>): void;
  /** P5 O7 M5c: the window that shows a page (electronWindowShown), for the window report per machine; none shows any without it. */
  windowShown?(client: ClientRef): ClientWindowShown | null;
  /** P5 O7 M5c: a URL a machine's services asked this device to open (../open-external.ts's `openForMachine`); none opens without it. */
  openUrl?(url: string, machine: MachineRef): OpenAnswer;
  /** P5 O7 M5c: a consent's callback listener (./remote-port.ts's `listenCallback` by default). */
  listenCallback?(handle: CallbackHandler): Promise<CallbackServer>;
  /** The UX wave (U6f): whether a caller is a live page of an app window (U6e's `isAppPage` bound to the app's URL); none is without it. */
  isAppPage?(client: ClientRef): boolean;
  /** The UX wave (U6f): whether the person owns the machine, as the roster says (`MachineState.owner`); null, the default: not known. */
  owns?(machine: MachineRef): boolean | null;
  /**
   * The Peers spec (§9): where a thread stands, from a read of sminos made for the ask (main's `peers.standing`), for the
   * resume of a send whose rule is `standing`; without it every such resume is refused, its standing unread.
   */
  standing?(machine: MachineRef, session: string): Promise<'live' | 'stopped' | 'ended' | 'unknown'>;
  /** RW10 G10: `<userData>`, the one folder a comment's screenshot is read from; none is without it. */
  pictures?: string;
  /** RW6: a Stop's or an answer's own record, so a quit doesn't forget it (src/main/intents/); none is kept without it. */
  record?: RecordAct;
  /** RW6: what each machine states of a session, held in one place (../sessions/stated.ts). */
  stated?: Pick<StatedSessions, 'streamed' | 'fed' | 'atLast'>;
  /** RW5: what is kept of the sessions no tab holds any more; none is without it. */
  kept?: KeptSessions;
  timing?: Partial<RemoteLaneBTiming>;
  now?(): number;
  log(line: string): void;
}

export interface RemoteLaneB {
  /** Whether the adapter takes `name` for an RL2 machine: §L's lane B acts, the substitutes, the paged read and (M4) the checkout's watches. */
  handles(name: CommandName): boolean;
  dispatch(link: RemoteLink, name: CommandName, input: unknown, ctx: MainContext): Promise<CommandResult<CommandName>>;
  /** RW6: the end of a send or a Stop answered pending, by the name its answer gave (`issues.pending`): `remote.outcome`. */
  outcome(act: string): Promise<CommandResult<CommandName>>;
  /** The tabs read again: the org rows (`laneOf`) changed. */
  refresh(): void;
  /**
   * Says a held session's record, last parts and `remote.session` again, for a page that has just subscribed: the pane's
   * own `session.get` is that page's announcement (`routeLaneB`), made after it subscribed (C1's subscribe-then-read).
   */
  replay(machine: MachineRef, app: string): void;
  /** P5 O7 M3: `remote.forward.open` and `.close`, main's handlers' (Interfaces §K). */
  forward: {
    open(input: CommandInput<'remote.forward.open'>): Promise<CommandResult<'remote.forward.open'>>;
    close(input: CommandInput<'remote.forward.close'>): Promise<CommandResult<'remote.forward.close'>>;
    /** The in-app browser's own way to a port, with no listener (src/main/browser/forwarded.ts). */
    grant(input: CommandInput<'remote.forward.open'>): Promise<CommandResult<CommandName>>;
    granted: RemoteForwards['granted'];
    connect: RemoteForwards['connect'];
    release: RemoteForwards['release'];
    refusal: RemoteForwards['refusal'];
  };
  /** P5 O7 M6: every RL2 machine's attention, from its feed, for the badge and the notifier. */
  attention: Pick<RemoteAttention, 'machines' | 'machine' | 'onChange' | 'sayAgain' | 'join' | 'terminalRequest'>;
  /** RW10 G3: what every RL2 machine's sessions say of themselves, for the notifier. */
  summaries: Pick<RemoteSummaries, 'of' | 'onChange' | 'sayAgain'>;
  /** The hosted store's H8: each machine's word on its questions, from its `sheet` feed. */
  sheetWords: Pick<RemoteSheets, 'words' | 'onWords' | 'names'>;
  /** P5 O7 M5a: `remote.openCopy` (main's handler's) and a remote artifact's files for Save As (src/main/library/files.ts). */
  artifacts: Pick<RemoteArtifacts, 'openCopy' | 'files' | 'scheme' | 'assets' | 'copyInto'>; // P5 O7 M5b: scheme, assets; UX wave U6b-2: copyInto
  /** 2026-12-23: the records of the sessions terminals hold on other machines (./remote-terminal.ts). */
  terminals: Pick<RemoteTerminals, 'inward' | 'answer' | 'held' | 'machineId' | 'terminal'>;
  /** Every subscription, feed, stream and forwarded port's listener closed: before the links, in the shutdown order. */
  stop(): void;
  /** M4c fix wave 2: the spawn attempts kept, by tab (tests): an act out, or its answer. */
  spawnsKept(): Array<{ key: string; state: 'out' | 'said' | 'unresolved' }>;
  /** The UX wave, U9 (M5): one of New chat's chooser reads of a machine answered (`routeLaneB` times them), for its timing line. */
  chooserRead(machine: MachineRef, read: ChooserRead, startedAt: number, answeredAt: number): void;
  /**
   * The Peers spec's M1 (§3, §4): the record of each session this adapter holds now, with the engine ids it binds its
   * `appSessionId` to; a lane let go takes its record with it. `onRecords` is told at each record read and each lane let go.
   */
  records(): readonly RemoteLaneBRecord[];
  /** RW6: the engine session the machine's session is live in, as this app last heard; null while it isn't, or isn't followed here. */
  conversation(machine: MachineRef, app: string): string | null;
  onRecords(listener: () => void): () => void;
}

/** A held lane's record, as Peers reads it. */
export type RemoteLaneBRecord = { machine: MachineRef; appSessionId: string; engineSessionId: string | null; continuedFrom: readonly string[] };

/**
 * The machine's acts that may go when it was away for long (`ActRequest.late`): a draft is saved as it is typed, by no
 * press, and names the revision it replaces; a cancel takes back what it names, and nothing else, whenever it comes.
 */
const LATE_ACTS: ReadonlySet<CommandName> = new Set<CommandName>(['session.drafts.set', 'session.terminalDraft.set', 'scm.remote.cancel', 'connectors.signInCancel']);
/** The engine-host acts §L offers for lane B, each sealed for the session's live launch. */
export const ENGINE_HOST_ACTS: ReadonlySet<CommandName> = new Set<CommandName>([
  'session.send', 'session.steer', 'session.interrupt', 'session.answer',
  'session.queue.edit', 'session.queue.promote', 'session.queue.setPaused', 'session.queue.hold', 'session.queue.remove',
  'session.setModel', 'session.setEffort', 'session.setThinking', 'session.setPermissionMode',
  'session.stopTask', 'session.sideQuestion', 'session.mcpToggle', 'session.mcpReconnect',
  'session.rewind', 'session.rewindFiles', 'session.forget', 'session.setKeep', 'session.generateTitle',
  'maws.ask.answer', 'side.question.clear', 'session.reloadPlugins', // P5 O7 M8 (§U)
  'session.steer.cancel', 'maws.pane.answer', // the UX wave (U9): behind `rl2.session-acts`; a pane's answer never resumes a session
  'session.steer.sendNow', // the UX wave (U4b): behind `rl2.send-now`
  'session.bash', 'session.memoryAppend',
  'session.tellAgent', 'session.applyFlagSettings', 'session.reloadSkills', // RW10 G10: behind `rl2.run-acts`
]);
/** The `machine` acts §L offers for lane B: placed by their args (or, a spawn, on the machine), neither a session nor a context. */
export const MACHINE_ACTS: ReadonlySet<CommandName> = new Set<CommandName>([
  'mods.setSessionOverride',
  'session.addDirectory', // also carries a launch: the engine changes first, then the services keep the folder
  'session.acquire',
  // P5 O7 M4: the checkout's writes, an upload's parts and the spawn
  'files.write', 'files.writePart', 'files.writeOutsidePart', 'files.upload', 'scm.stage', 'scm.unstage', 'scm.discard', 'scm.commit', 'scm.push', 'scm.pr.create', 'scm.remote.cancel',
  'session.spawn',
  // P5 O7 M5c: a page's two lease commands that run the owner's connector tools (`converse` by effect on the artifact);
  // Send to's send and cancel (`manage`); the owner's connections, sign-ins and grants (`machine-admin`, a step-up each)
  'connectors.call', 'connectors.refresh',
  'delivery.connect', 'delivery.send', 'delivery.cancel',
  'connectors.servers', 'connectors.connect', 'connectors.reconnect', 'connectors.disconnect', 'connectors.signIn', 'connectors.signInCancel',
  'artifacts.grantConnectorTool', 'artifacts.revokeConnectorTool',
  'connectors.signInDynamicServer',
  'connectors.signInServer', // P5 O7 M8: the session's MCP widget's Sign in, the entry read on the machine
  'session.projects.addFolder', // P5 O7 M9: the remote setup's registration (`machine-admin`, the machine's owners')
  'session.projects.link', 'session.projects.relocate', 'session.projects.update', 'session.projects.remove', // the project registry (M9, §I's acts): the machine's owners' (`machine-admin`)
  'session.terminalDraft.set',
  'session.history.append',
  'session.drafts.set', // P5 O8 M6a: the caller's own draft, kept per member on the machine (`converse`)
  // the UX wave (U9): behind `rl2.session-acts`; archive, unarchive and rename `manage`, a dismissal `converse`; M2: a fork
  // in place, the machine's owners', stepped up and answered within its command's budget, never through the spawn table
  'session.worktree.remove',
  'session.delete', 'session.archive', 'session.update', 'session.rename', 'attention.acknowledge', 'session.fork',
  'side.thread.open', // RW10 G10, behind `rl2.side-threads`: a comment's pictures in it (./remote-side.ts), by a fork's right
  // the UX wave (U6f): behind `rl2.outside-files`; a file outside a session's folders opened, listed, chosen and saved
  ...OUTSIDE_ACTS,
]);
/**
 * The project registry (Interfaces §G, "Older peers"): what goes only to a machine whose RL2 handshake lists
 * `rl2.project-acts`. An older endpoint could pass by a field it does not know (`addFolder`'s `into`, `own`) and do a
 * plain add unsaid, so each is refused here before it goes, `not-offered`, as an older peer's missing offer reads.
 * `resolve` is the adapter's to send for that reason, as a call by name. The check at the command's start is not the
 * last: each act carries the capability as `requires` (judged at each transmission, so one waiting on Touch ID or resent
 * on the next channel follows that channel's peer), and `resolve` goes `oneChannel`, on the channel it was checked on.
 */
const PROJECT_CALLS: ReadonlySet<CommandName> = new Set<CommandName>(['session.projects.resolve']);
/**
 * The UX wave (U9; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §1): what `REMOTE_NEEDS`
 * names goes only to a machine whose handshake lists it. A current channel's peer that lacks it is refused here,
 * `not-offered`, nothing sent; with no channel current an act waits under the link's hold (no outbox, A4), carrying the
 * capability as `requires` for the channel it goes on to judge. The archived sessions' read (`session.list`) is the
 * adapter's to send for that reason, a call by name on the channel it was checked on. RW10 G7: so is `session.fates`.
 */
const SESSION_CALLS: ReadonlySet<CommandName> = new Set<CommandName>(['mods.list', 'spaces.instructions', 'session.list', 'session.fates', 'session.terminalDraft.get', 'ownerChannel.folds', 'session.worktree.preview', 'session.deletions.preview']);
/**
 * The UX wave (U5b-2, M8): git's reads behind `rl2.git-reads` (REMOTE_NEEDS), the adapter's to send for the same reason as
 * the archived read, each on the channel it was checked on and naming its session for the endpoint's checkout rule.
 */
const GIT_READ_CALLS: ReadonlySet<CommandName> = new Set<CommandName>(['git.branchCommits', 'git.commitDiff', 'git.changesSince']);
// The newer field on a waking press goes only to an endpoint offering the act itself.
function pressedCapability(pressed: unknown): string {
  const host = record(pressed)?.host;
  if (host === ENGINE_ADD_DIRECTORY_CAPABILITY) return ADD_DIRECTORY_CAPABILITY;
  return host === ENGINE_COMPOSER_ACTS_CAPABILITY ? COMPOSER_ACTS_CAPABILITY : PRESSED_WAKES_CAPABILITY;
}

/** The capability an act carries as `requires`: the project registry's, else the one REMOTE_NEEDS names. */
// board 951: and the keystroke's speculative acquisition, the capability of an endpoint that reads `speculative`
const offeredBy = (name: CommandName, fields: Fields): string | undefined =>
  name === 'session.fork' && record(fields.target)?.kind === 'newWorktree' ? WORKTREE_FORK_CAPABILITY : REMOTE_NEEDS[name];
const requiredBy = (name: CommandName, fields: Fields): string | undefined =>
  needsProjectActs(name, fields) ? PROJECT_ACTS_CAPABILITY : name === 'session.acquire' && fields.pressed !== undefined ? pressedCapability(fields.pressed) : name === 'session.acquire' && isSpeculativeAcquire(fields) ? SPECULATIVE_ACQUIRE_CAPABILITY : offeredBy(name, fields);
// `needsProjectActs` (../machines/project-acts-peer.ts) names what needs the capability; this Mac's daemon is checked by it too
/** Acts the endpoint always asks a step-up of, signed before the first copy goes (no round trip to be asked). */
const STEPPED_UP: ReadonlySet<CommandName> = new Set<CommandName>(['delivery.connect', 'session.projects.addFolder', 'session.projects.link', 'session.projects.relocate', 'session.fork', 'side.thread.open']);
/**
 * The UX wave (U9, M2): `machine` acts whose work on the machine outlasts the pending bound, answered up to their
 * command's budget past it (`answerMs`): a fork answers once its setup reached `launching`, as a spawn's bound has it.
 */
const BUDGETED_ACTS: ReadonlySet<CommandName> = new Set<CommandName>(['session.fork']);
// P5 O7 M5c ("O4's surfaces: the grade"): the six lease reads, sent as calls by name (./remote-connectors.ts)
export { MACHINE_CALLS } from './remote-connectors';
/**
 * Reads the pane makes that no row offers, answered here from one that is. The UX wave (obs 4): `engine.models` with no
 * route is offered (`rl2.engine-models`) and goes to the machine; with one it is still answered here. RW10 G7: a page's
 * following of a session's `session.fates` asks nothing there: the session's `checkout` feed follows it for this app.
 */
export const SUBSTITUTES: ReadonlySet<CommandName> = new Set<CommandName>(['attention.request', 'engine.models', 'session.fates.follow']);
/** RW5: a launch as main holds it, told in its stream's order, and the whole events of a range of it, the machine's to give. */
export const LAUNCH_READS: ReadonlySet<CommandName> = new Set<CommandName>(['session.open', 'session.content', 'session.recentContent', 'session.earlier']); // RW10 G13: session.earlier
/** Reads offered as calls that the adapter makes in pages the channel carries (./remote-history.ts). */
export const PAGED_READS: ReadonlySet<CommandName> = new Set<CommandName>(['session.events', 'files.read']); // files.read: M4's milestone review
/**
 * P5 O7 M8: calls the adapter gives a target before they go (`fs.tasks`' session, `fs.unfollow`'s agents), and the
 * follows it keeps track of for them (`fs.agentEvents`, m8-3's task review).
 */
export const TARGETED_CALLS: ReadonlySet<CommandName> = new Set<CommandName>(['fs.tasks', 'fs.unfollow', 'fs.agentEvents']);
/** RW6: a Stop or an answer goes on the channel it was pressed on, and only this soon, however long it takes to write down. */
const PRESSED_WAITS_MS = 2_000;
/** RW8: how long a Stop pressed on a message whose turn has not opened waits for that turn. */
const TURN_OPENS_MS = 2_000;
const takenBack = (name: CommandName, machine: string): CommandResult<CommandName> => outcomeAsResult(name, machine, { state: 'refused', reason: 'withdrawn' });
const SENDS: ReadonlySet<CommandName> = new Set<CommandName>(['session.send', 'session.steer']);
const OPERATIONS: ReadonlySet<string> = new Set<string>(OPERATION_COMMANDS);
export const NOT_OPEN = 'open the session to drive it';
/** The remote drill-in: `fs.agentEvents` takes no byte budget, so an agent's disk window past the channel's bound can't cross. */
export const AGENT_TOO_LARGE = (machine: string) => `This agent’s transcript on ${machine} is too large to show here yet`;

// ---- harness: a stand-in for another machine's acts ---------------------------------------------------------------------
// The project registry's e2e (src/main/org/registry-fixture.ts, M11): a harness build's fixture answers some commands
// for machines that are not there, ahead of every link, step-up and send, as C5's `interceptCommand` answers a command
// for this Mac. Only a harness build's main installs one (app.ts's guard on `__MAWS_HARNESS_BUILD__`); otherwise none is
// set and `routeLaneB` is as before.
/** Answers a command for another machine, or undefined to leave it to the link. */
export type MachineStandIn = (machine: MachineRef, name: CommandName, input: unknown) => CommandResult<CommandName> | undefined;
let machineStandIn: MachineStandIn | null = null;
/** Installs the stand-in (one at a time); returns its removal. */
export function standInForMachines(standIn: MachineStandIn): () => void {
  if (machineStandIn !== null) throw new Error('a machine stand-in is already installed');
  machineStandIn = standIn;
  return () => {
    if (machineStandIn === standIn) machineStandIn = null;
  };
}

/**
 * The router's `remote`: a name the adapter handles, for a machine `remote` answers, goes to it; everything else to
 * `base`; `session.search` refused `not-offered` (an endpoint older than M6) is answered `host_unavailable`. A `session.get` of an RL2 machine's session is a pane's opening read, after its page subscribed: once answered,
 * the adapter says that session's state again, so a reloaded page or a second window has what was said before it listened.
 */
const withoutResume = (input: unknown): unknown => {
  if (typeof input !== 'object' || input === null || !('resume' in input)) return input;
  const rest: Fields = { ...input };
  delete rest.resume;
  return rest;
};

/** RW4: what a page lets go of is the machine's to hear, whatever the person may still read there. */
const LETS_GO: ReadonlySet<CommandName> = new Set<CommandName>(['files.unwatch', 'git.unwatch', 'fs.unfollow']);

/** RW4: a machine's answer about many of its sessions, without those closed to this person. */
function withoutBarred(name: CommandName, answer: CommandResult<CommandName>, barred: (session: string) => boolean): CommandResult<CommandName> {
  if (!answer.ok) return answer;
  if (name === 'session.search') {
    const value = answer.value as CommandOutput<'session.search'>;
    return { ok: true, value: { ...value, hits: value.hits.filter((hit) => !barred(hit.appSessionId)) } } as CommandResult<CommandName>;
  }
  if (name === 'session.list') {
    const value = answer.value as CommandOutput<'session.list'>;
    return { ok: true, value: { ...value, sessions: value.sessions.filter((record) => !barred(record.appId)) } } as CommandResult<CommandName>;
  }
  if (name === 'session.digests') {
    const value = answer.value as CommandOutput<'session.digests'>;
    return { ok: true, value: { ...value, digests: value.digests.filter((digest) => !barred(digest.appSessionId)) } } as CommandResult<CommandName>;
  }
  if (name === 'attention.list') return { ok: true, value: (answer.value as CommandOutput<'attention.list'>).filter((item) => !barred(item.appSessionId)) } as CommandResult<CommandName>;
  return answer;
}

export function routeLaneB(base: RemoteDispatch, remote: (machine: MachineRef) => RemoteLink | null, laneB: RemoteLaneB, socket: (machine: MachineRef) => boolean = () => false): RemoteDispatch {
  const routed: RemoteDispatch = async (machine, name, input, ctx) => {
    const stood = machineStandIn?.(machine, name, input); // a harness build's fixture alone (above)
    if (stood !== undefined) return stood;
    const link = laneB.handles(name) ? remote(machine) : null;
    // a later step of a press (a Send now after its move, an edit's rewind after its start): the machine was away meanwhile
    if (link !== null && ctx.pressedAt !== undefined && link.stoodSince?.(ctx.pressedAt) === false) return awayMeanwhile(name, link.name);
    if (link !== null) return laneB.dispatch(link, name, input, ctx);
    // RW1's delayed controls: a Stop bound to what its window showed is checked by this adapter alone; a machine reached
    // another way would run it unbound, or refuse the field, so it is not sent. RW6: but for a profile linked by its socket
    // (`socket`), whose engine host holds a Stop and an answer to their bindings itself, as this Mac's own does
    if (name === 'session.interrupt' && !socket(machine) && Object.hasOwn((input ?? {}) as object, 'presented')) {
      return { ok: false, error: ipcError('host_unavailable', failureWords(name, 'its machine isn’t connected'), { refusal: 'unreachable' }) };
    }
    // A request observed over RL2 must not reach an adapter that cannot bind the answer.
    if (name === 'session.answer' && !socket(machine) && Object.hasOwn((input ?? {}) as object, 'presentedEventId')) return failure('host_unavailable', 'Not answered: the machine isn’t connected', { refusal: 'unreachable' });
    // Peers: a send's `resume` is this adapter's to judge; a machine reached another way decides no resume on a send, and
    // its host may be older than the field
    const result = await base(machine, name, SENDS.has(name) ? withoutResume(input) : input, ctx);
    const app = (input as { appSessionId?: unknown } | null | undefined)?.appSessionId;
    if (name === 'session.get' && typeof app === 'string' && remote(machine) !== null) laneB.replay(machine, app);
    // Keep the older error code, but let the palette tell a machine too old to search from a link that went down.
    if (name === 'session.search' && !result.ok && (result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'not-offered' && remote(machine) !== null) {
      return { ok: false, error: ipcError('host_unavailable', `session.search: machine ${remote(machine)!.name} offers no search`, { refusal: 'not-offered' }) };
    }
    return result;
  };
  // 2026-12-23: a terminal session's record is main's to say: the page's read of it is answered from what is held here, as
  // is (null while there is none), and `remote.terminal` said again; what goes to the machine names it as the machine does
  const about: RemoteDispatch = async (machine, name, input, ctx) => {
    const link = remote(machine);
    if (link === null) return routed(machine, name, input, ctx);
    const app = (input as { appSessionId?: unknown } | null | undefined)?.appSessionId;
    // RW4: nothing read of a session, or a machine, this person's access to was taken away is given out, an answer that was
    // on its way included. `laneA.*` reads only what its own watch holds, which ended with it
    const grade = gradeOf(name);
    const floor = typeof grade === 'object' ? grade.floor : grade;
    const reads = !name.startsWith('laneA.') && !LETS_GO.has(name) && (floor === 'list' || floor === 'view' || name === 'session.fates'); // RW10 G7: graded `manage`, and a read
    const owner = ownerOf(link);
    const sheet = name.startsWith('sheet.') ? (input as { session?: unknown } | null | undefined)?.session : undefined;
    // a sheet is its keeper's, whichever session's storage holds it
    const of = typeof app === 'string' ? [app] : typeof sheet === 'string' ? laneB.sheetWords.names(machine, sheet) : ctx.session === undefined ? [] : [ctx.session];
    const mark = owner.mark();
    const barred = () => reads && (owner.barred() || of.some((id) => owner.closedSince(mark, id)));
    const refused = () => refusalError(name, link.name, { code: 'removed' });
    if (barred()) {
      if (name === 'session.get' && typeof app === 'string') laneB.replay(machine, app); // a page that just subscribed hears why
      return refused();
    }
    const held = name === 'session.get' && typeof app === 'string' ? laneB.terminals.held(machine, app) : undefined;
    if (held !== undefined) return { ok: true, value: held } as CommandResult<CommandName>;
    if ((name === 'session.drafts.get' || name === 'session.drafts.set') && typeof app === 'string' && laneB.terminals.terminal(machine, app)) {
      const { appSessionId: session, ...draft } = input as CommandInput<'session.drafts.set'>;
      const answer = await routed(machine, name === 'session.drafts.get' ? 'session.terminalDraft.get' : 'session.terminalDraft.set', { session, ...draft }, ctx);
      if (name === 'session.drafts.set' && answer.ok) return { ok: true, value: undefined }; // legacy command stays void
      return barred() ? refused() : answer;
    }
    const asked = laneB.terminals.inward(machine, name, input, ctx);
    const answer = laneB.terminals.answer(machine, name, await routed(machine, name, asked.input, asked.ctx));
    return barred() ? refused() : withoutBarred(name, answer, (id) => owner.closedSince(mark, id));
  };
  // the UX wave, U9 (M5): New chat's chooser reads a machine's projects and its home's first page together
  return async (machine, name, input, ctx) => {
    const read = chooserReadOf(name, input);
    if (read === null || remote(machine) === null) return about(machine, name, input, ctx);
    const startedAt = Date.now();
    const result = await routed(machine, name, input, ctx);
    laneB.chooserRead(machine, read, startedAt, Date.now());
    return result;
  };
}

/** The read of New chat's chooser a command is (its projects, or its home's first page of folders), or null. */
function chooserReadOf(name: CommandName, input: unknown): ChooserRead | null {
  if (name === 'session.projects.list') return name;
  if (name !== 'machine.folders.list') return null;
  const fields = record(input) ?? {};
  return fields.path === undefined && fields.cursor === undefined && fields.open === undefined ? name : null;
}

type Fields = Record<string, unknown>;
type Send = { name: CommandName; fields: Fields; pressedAt: number; /** RW10 G2: a control's on the send's wire: what its window showed. */ shown?: Shown; /** RW6: the person's message it is a go of. */ attempt?: Attempt; resolve(result: CommandResult<CommandName>): void };
/** One session's lane: its fold, whether a tab holds it, its sends, and the resume out for it. */
type Lane = { session: RemoteSession; open: boolean; /** RW4: a window showed it when its tabs were last read. */ shown: boolean; sends: Send[]; sending: boolean; acquiring: Promise<CommandResult<CommandName>> | null };
type Context = { launchId: string; engineSessionId: string };
/** What a machine wakes a session for: the conversation pressed on, and for a rewind where it stood. */
type Wakes = { pressed?: PressedOn; sendBy?: number; name: CommandName };

const record = (value: unknown): Fields | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null);
const failure = (code: IpcErrorCode, message: string, issues?: unknown): CommandResult<CommandName> => ({ ok: false, error: ipcError(code, message, issues) });
/** m8-3 review (C, round 2): a session's agent follows this device holds, and its agent reads still out (each may hold one). */
type Follows = { followed: Set<string>; reading: Map<Promise<unknown>, string> };
const withoutUploads = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'uploads'));

/** RW5: how long an ask for a launch waits for its tab to be read, and how often it looks. */
const LANE_WAIT_MS = 500;
const LANE_POLL_MS = 20;
/** RW5: an engine host's words for a history cursor it did not give, or lost (src/engine-host/fs/history-answer.ts). */
const UNKNOWN_CURSOR = 'unknown history cursor';
/** RW4: a newest history window the link failed to carry is read again this often, and so many times. */
const HISTORY_RETRY_MS: readonly [number, number] = [1_000, 30_000];
const HISTORY_RETRIES = 6;
/** RW6: how many ends of acts answered pending are kept to be asked for. */
const ENDS_KEPT = 100;
const uncarried = (answer: CommandResult<CommandName>): boolean => !answer.ok && (answer.error.code === 'host_unavailable' || answer.error.code === 'timeout');

export function createRemoteLaneB(given: RemoteLaneBDeps): RemoteLaneB {
  // 2026-12-23: what a machine says of a terminal session by its record's id reaches the windows under the session's own
  const deps: RemoteLaneBDeps = { ...given, emit: (machine, name, payload) => given.emit(machine, name, FEED_EVENTS.has(name) ? terminals.outward(machine, name, payload) : payload) };
  const timing: RemoteLaneBTiming = { ...REMOTE_LANE_B_TIMING, ...deps.timing };
  const now = deps.now ?? Date.now;
  const machines = new Map<MachineRef, { link: RemoteLink; lanes: Map<string, Lane>; off(): void }>();
  const shown = shownSessions(deps.layout, deps.local, deps.showing);
  let revision = 0;
  const nextRevision = () => (revision = Math.max(revision + 1, now()));
  const sessionOf = (machine: MachineRef, app: string) => machines.get(machine)?.lanes.get(app)?.session;
  const recordListeners = new Set<() => void>(); // the Peers spec's M1
  const recordsChanged = () => {
    for (const listener of [...recordListeners]) listener();
  };
  // P5 O7 M6: one machine-wide attention feed per link; once it is fed (fix wave 5), the sessions' streams say no attention of
  // their own, and when it stops (no feed on the channel) they say theirs again (fix wave 1)
  const attention = createRemoteAttention({
    remote: deps.remote,
    onRemote: deps.onRemote,
    emit: deps.emit,
    timing,
    unfed: (machine) => {
      for (const lane of machines.get(machine)?.lanes.values() ?? []) lane.session.replayAttention();
    },
    stood: (machine) => {
      for (const { session } of machines.get(machine)?.lanes.values() ?? []) if (session.running) session.publish(); // RW4
    },
    streamItems: (machine) => [...(machines.get(machine)?.lanes.values() ?? [])].flatMap((lane) => lane.session.attentionItems()), // fix wave 3
    // the question sheet's C6.2 (Z9): a sheet item goes under the row the org's listings give its session, or under a lane
    // this app holds; `rowsChanged` places them again when either moves
    laneOf: (machine, session) => deps.laneOf?.(machine, session) ?? null,
    holds: (machine, app) => machines.get(machine)?.lanes.get(app)?.open === true, // a lane a tab holds, not one a send keeps
    log: deps.log,
  });
  const summaries = createRemoteSummaries({ remote: deps.remote, onRemote: deps.onRemote, emit: deps.emit, timing, log: deps.log }); // RW10 G3
  const statedAs = new Map<string, string>(); // RW6: the terminal session each feed's statement is held for, by the feed
  const folders = createRemoteFolders({ save: (link, fields) => save(link, 'folder.write', fields), remote: deps.remote, emit: deps.emit, log: deps.log, feedRetryMs: timing.feedRetryMs }); // RW9 F1
  const checkout = createRemoteCheckout({
    remote: deps.remote,
    emit: deps.emit,
    timing,
    recordRemoved(machine, app) {
      sessionOf(machine, app)?.stop('removed', true);
      deps.emit(machine, 'session.removed', { appSessionId: app as EventPayload<'session.removed'>['appSessionId'], revision: nextRevision() });
    },
    recordChanged(machine, app, record) {
      terminals.recordChanged(machine, app, record);
      sessionOf(machine, app)?.recordChanged(record);
    },
    following(machine, app) {
      terminals.following(machine, app);
      sessionOf(machine, app)?.fed();
    },
    stopped(machine, app, reason, granted) {
      terminals.stopped(machine, app);
      // RW4: an idle session has no stream to say it. A tab may hold it beside its terminal's (`feedHolders`)
      if (reason === 'removed') sessionOf(machine, app)?.stop('removed', true);
      else if (granted) void sessionOf(machine, app)?.doubt();
    },
    unfollowed: (machine, app) => sessionOf(machine, app)?.unfollowed(),
    stated(machine, app, payload) {
      // a terminal's under the name its windows use, and taken back there whatever its record is now
      const key = `${machine}\n${app}`;
      const before = statedAs.get(key) ?? null;
      const terminal = payload === null ? null : terminals.sessionOf(machine, app);
      if (before !== null && before !== terminal) deps.stated?.fed(machine, before, 'A', null);
      if (terminal === null) statedAs.delete(key);
      else {
        statedAs.set(key, terminal);
        deps.stated?.fed(machine, terminal, 'A', payload);
      }
      deps.stated?.fed(machine, app, 'B', payload);
    },
    log: deps.log,
  });
  /**
   * 2026-12-23: one feed of a session has two holders where a terminal took it over from MAWS and a tab stands on each of
   * its names: its stream's and its record's. It closes with the last.
   */
  const feedHolders = new Map<string, Set<'stream' | 'record'>>();
  const feedFor = (holder: 'stream' | 'record'): Pick<RemoteCheckout, 'open' | 'close'> => ({
    open(link, app) {
      const key = `${link.machine}\n${app}`;
      feedHolders.set(key, (feedHolders.get(key) ?? new Set()).add(holder));
      checkout.open(link, app);
    },
    close(machine, app) {
      const key = `${machine}\n${app}`;
      const holders = feedHolders.get(key);
      holders?.delete(holder);
      if (holders !== undefined && holders.size > 0) return;
      feedHolders.delete(key);
      checkout.close(machine, app);
    },
  });
  const streamFeed = feedFor('stream');
  const terminals: RemoteTerminals = createRemoteTerminals({
    local: deps.local,
    layout: deps.layout,
    remote: deps.remote,
    laneOf: (machine, session) => deps.laneOf?.(machine, session) ?? null,
    checkout: feedFor('record'),
    emit: (machine, name, payload) => given.emit(machine, name, payload),
    lingerMs: timing.unsubscribeLingerMs,
    log: deps.log,
  });
  /**
   * m8-3's task review (C): the agents this device follows per session, by link (each `fs.agentEvents` answered starts or
   * holds one, held by this device's channel on the machine), so a session-wide unfollow lets go of these alone.
   */
  const follows = new Map<RemoteLink, Map<string, Follows>>();
  /** Each session's upload in flight (machine and session): the next waits for it. */
  const uploads = new Map<string, Promise<unknown>>();
  /** P5 O7 M4: each New chat tab's spawn, kept by the tab it is made from (remote-spawn.ts). */
  const spawns = createSpawnAttempts({ now, log: deps.log, pendingMs: timing.spawnPendingMs, tombstoneMs: timing.spawnKeptMs, bounded: (handle, deadline) => bounded(handle, deadline) });
  // P5 O7 M3: terminals and forwarded ports
  const ptys = createRemotePty({ remote: deps.remote, emit: deps.emit, bounded: (handle, deadline) => bounded(handle, deadline), pendingMs: timing.sendPendingMs, timing, now, log: deps.log });
  const forwards = createRemoteForwards({ remote: deps.remote, listen: deps.listen ?? listenLoopback, bounded: (handle, deadline) => bounded(handle, deadline), pendingMs: timing.sendPendingMs, timing, now, log: deps.log });
  // P5 O7 M5c: the client port's answers and the consents' listeners; the window report per machine; the leases' gate
  const port = createRemotePort({
    remote: deps.remote,
    onRemote: deps.onRemote,
    openUrl: deps.openUrl ?? (() => ({ opened: false, reason: 'opening a URL is not wired in this process' })),
    ...(deps.listenCallback !== undefined && { listen: deps.listenCallback }),
    timing: { consentConnectMs: timing.consentConnectMs, consentSignInMs: timing.consentSignInMs, consentActMs: timing.sendPendingMs },
    log: deps.log,
  });
  const windows = createRemoteWindows({ windowShown: deps.windowShown ?? (() => null), report: reportWindow, close: (link, leaseId) => closeLease(link, leaseId, deps.log), log: deps.log });
  const connectors = createRemoteConnectors({
    remote: deps.remote,
    onRemote: deps.onRemote,
    emitOwn: deps.emitOwn ?? (() => {}),
    windows,
    port,
    act: (link, name, fields, options) => machineAct(link, name, fields, now() + timing.sendPendingMs, options),
    log: deps.log,
  });
  // the UX wave (U6f): a file outside a session's folders, read, listed, chosen and saved there
  const outside = createRemoteOutsideFiles({
    call: (link, name, fields, { label, boundTo }) => readInPages(link, name, fields, deps.log, label, boundTo !== undefined ? { boundTo } : {}),
    act: (link, name, fields, { oneChannel, deadline }) => name === 'files.writeOutside' ? save(link, name, fields) : machineAct(link, name, fields, deadline, oneChannel ? { oneChannel: true } : {}),
    isAppPage: deps.isAppPage ?? (() => false),
    owns: deps.owns ?? (() => null),
    now,
    pendingMs: timing.sendPendingMs,
    holdMs: (link) => budgetedMs(link.budgets, 'files.read') ?? timing.carriedCallMs,
    log: deps.log,
  });
  // the question sheet's C6.2 (§Q3): a session's sheet on the machine, and the machine's `sheet` feed
  const sheets = createRemoteSheets({ remote: deps.remote, onRemote: deps.onRemote, emit: deps.emit, bounded: (handle, deadline) => bounded(handle, deadline), timing, now, log: deps.log });
  // P5 O7 M5a: artifacts
  const artifacts = createRemoteArtifacts({
    remote: deps.remote,
    local: deps.local, // the fix wave's review: a frame URL naming this Mac is served here alone
    onRemote: deps.onRemote,
    emit: deps.emit,
    machines: deps.artifactMachines ?? new ArtifactMachines(),
    bounded: (handle, deadline) => bounded(handle, deadline),
    pendingMs: timing.sendPendingMs,
    feedRetryMs: timing.feedRetryMs,
    ...(deps.docChannel !== undefined && { docChannel: deps.docChannel }),
    documentOpenMs: timing.documentOpenMs,
    heard: (machine, name, payload) => port.heard(machine, name, payload), // P5 O7 M5c: a consent's flow's end
    openPath: deps.openPath ?? (async () => 'opening a copy is not wired in this process'),
    ...(deps.tempDir !== undefined && { tempDir: deps.tempDir }),
    env: deps.env ?? {},
    readFolderFile: (link, fields) => folders.readFile(link, fields), // RW9 F3
    readSessionFile: (link, fields, client, options) => outside.read(link, fields, client, { ...options, copy: true }), // the UX wave (U6f): a copy's read
    now,
    log: deps.log,
  });

  // ---- Lanes, the tabs and the links -------------------------------------------------------------------------------------

  /** The machine's lanes under `link`; a new link for the machine (its roster entry made again) ends what the old one carried. */
  // P5 O15 M2b: each session's count of its stream's answers, kept across its records (a new link makes them again)
  const answerCounts = new Map<string, number>();
  const countAnswer = (machine: MachineRef, app: string): number => {
    const n = (answerCounts.get(`${machine}/${app}`) ?? 0) + 1;
    answerCounts.set(`${machine}/${app}`, n);
    return n;
  };

  function lanesOf(link: RemoteLink): Map<string, Lane> {
    const held = machines.get(link.machine);
    if (held !== undefined && held.link === link) return held.lanes;
    if (held !== undefined) for (const [app, lane] of held.lanes) end(link.machine, app, lane, 'closed');
    const lanes = new Map<string, Lane>();
    const off = link.onState((state) => {
      if (link.ended() === 'removed') {
        // RW4: this Mac's access there was taken away: an idle session has no subscription to hear it on
        for (const { session } of lanes.values()) if (session.state.ended !== 'removed') session.stop('removed');
        return;
      }
      if (state !== 'up') return;
      for (const [app, lane] of lanes) {
        opens.get(`${link.machine}/${app}`)?.up();
        if (lane.open && lane.session.state.ended !== null) lane.session.start(); // RW4: access may be back, or the session placed
      }
    });
    held?.off();
    machines.set(link.machine, { link, lanes, off });
    return lanes;
  }

  /** The UX wave, U9 (M5): each remote tab's open, from the moment its interest opened the session, for its timing line. */
  const opens = new Map<string, OpenTiming>();
  const keptB = deps.kept?.of('B'); // RW5
  /** RW5: the sessions a window read the history of with no tab of them open here. */
  const readElsewhere = new Set<string>();
  const chooser = chooserTimings(deps.log);

  function open(machine: MachineRef, app: string): void {
    const link = deps.remote(machine);
    if (link === null) return;
    const lanes = lanesOf(link);
    let lane = lanes.get(app);
    const seen = lane?.open !== true && keptB?.seen(link, app) === true; // RW5
    const kept = seen ? (keptB!.take(link, app) as KeptApp | null) : null;
    if (lane === undefined) {
      const stream = { lane: 'B' as const, conversation: undefined as unknown, launch: null as string | null, current: false }; // RW6
      const session = new RemoteSession({
        machine,
        app,
        link,
        emit: <N extends EventName>(on: MachineRef, name: N, payload: EventPayload<N>) => {
          deps.emit(on, name, payload);
          if (name === 'remote.view') {
            const { view } = payload as EventPayload<'remote.view'>;
            stream.current = view?.state === 'current' && !view.missing.includes('status');
            deps.stated?.streamed(machine, app, view === null ? null : { ...stream });
          }
          if (name !== 'session.changed') return;
          opens.get(`${machine}/${app}`)?.record();
          recordsChanged(); // the Peers spec's M1
        },
        // RW6: one that doesn't read is told to no window, and takes back what the last one said
        status(status) {
          Object.assign(stream, { conversation: status?.conversation, launch: status === null || status.process === 'exited' ? null : status.launchId });
          deps.stated?.streamed(machine, app, { ...stream });
        },
        timing,
        revision: nextRevision,
        subscribed: () => streamFeed.open(link, app), // P5 O7 M4: the checkout feed beside the stream
        followed: () => checkout.follows(machine, app), // its record, which an idle stream waits for
        attentionStanding: () => attention.standing(machine), // RW4
        attentionFed: () => attention.fed(machine), // fix waves 1, 5: the feed's items are the session's attention once fed
        attentionChanged: () => attention.streamsChanged(machine, app), // fix wave 4: the badge and the notifier hear them
        othersSession: () => deps.othersOf?.(machine, app) ?? false, // board #525: a refused read is a reader's grade only there
        nextAnswer: () => countAnswer(machine, app), // P5 O15 M2b
        shown: () => shown(machine, app), // RW4
        seen, // RW5
        kept,
        recentContent: () => recentContent(link, app), // RW5
        revoked() {
          // RW4: what is followed and held beside the stream goes with it
          streamFeed.close(machine, app);
          attention.streamsChanged(machine, app);
          recordsChanged();
        },
        log: deps.log,
      });
      lanes.set(app, (lane = { session, open: false, shown: false, sends: [], sending: false, acquiring: null }));
      opens.set(`${machine}/${app}`, openTiming(link.name, app, link.state() === 'up', now, deps.log));
    } else if (keptB !== undefined && !lane.open) lane.session.comeBack(kept); // a send still out kept the lane
    const was = lane.open;
    lane.open = true;
    // RW4: a session closed to this person is asked for again when it comes on screen (or the link returns, `lanesOf`), not
    // at each move of any tab
    const on = shown(machine, app);
    if (readElsewhere.delete(`${machine}/${app}`)) lane.session.readElsewhere();
    if (!was || !ownerOf(link).barred(app) || (on && !lane.shown)) lane.session.start();
    lane.shown = on;
    if (!was) attention.rowsChanged(); // C6.2 (Z9): a lane opened, or one a send kept opened again, places its sheet items
  }

  /** A lane's stream and feed closed, said as `ended` when given. */
  function end(machine: MachineRef, app: string, lane: Lane, ended?: string): void {
    lane.session.stop(ended);
    deps.stated?.streamed(machine, app, null); // RW6: a stop is quiet, and the lane may be held for a send still out
    streamFeed.close(machine, app);
  }

  function close(machine: MachineRef, app: string): void {
    const lanes = machines.get(machine)?.lanes;
    const lane = lanes?.get(app);
    if (lane === undefined) return;
    const was = lane.open;
    lane.open = false;
    const kept = was ? lane.session.kept() : null; // RW5
    if (kept !== null) keptB?.put(lane.session.link, app, kept.value, kept.bytes);
    end(machine, app, lane);
    forget(machine, app, lane);
    if (was) attention.rowsChanged(); // C6.2 (Z9): a lane closed, though a send keeps it, no longer places its sheet items
  }

  /** A lane no tab holds and with no send out is let go. */
  function forget(machine: MachineRef, app: string, lane: Lane): void {
    if (lane.open || lane.sending || lane.sends.length > 0) return;
    const lanes = machines.get(machine)?.lanes;
    if (lanes?.get(app) !== lane) return;
    lanes.delete(app);
    opens.delete(`${machine}/${app}`);
    lane.session.release();
    if (lane.session.attentionItems().length > 0) attention.streamsChanged(machine, app); // fix wave 4: its items leave the streams'
    if (lane.session.state.record !== null) recordsChanged(); // the Peers spec's M1: its record goes with it
  }

  const interest = createRemoteInterest({
    layout: deps.layout,
    local: deps.local,
    isRemote: (machine) => deps.remote(machine) !== null,
    isLaneA: (machine, session) => deps.laneOf?.(machine, session) === 'A',
    lingerMs: timing.unsubscribeLingerMs,
    ...(deps.starting !== undefined && { starting: deps.starting }), // RW9 F6
    ...(deps.showing !== undefined && { showing: deps.showing }), // RW10 G10
    ...(deps.replying !== undefined && { replying: deps.replying }), // RW10 G3
    open,
    close,
    left: (machine, app) => void Object.assign(machines.get(machine)?.lanes.get(app) ?? {}, { shown: false }),
  });
  const offRemote = deps.onRemote(() => {
    for (const link of [...follows.keys()]) if (deps.remote(link.machine) !== link) follows.delete(link);
    spawns.linksChanged(deps.remote); // M4c fix wave 2: a spawn out on a link that ended can't be known
    ptys.linksChanged(); // P5 O7 M3: a terminal or a forward on a link that ended ends
    forwards.linksChanged();
    for (const [machine, { link, lanes, off }] of [...machines]) {
      if (deps.remote(machine) === link) continue;
      for (const [app, lane] of lanes) end(machine, app, lane, 'closed');
      off();
      machines.delete(machine);
    }
    interest.refresh();
    terminals.refresh();
  });

  // ---- Acts ----------------------------------------------------------------------------------------------------------------

  /** Whether the endpoint accepted the act (its `ack`), followed from the act's making to its outcome. */
  function acceptance(handle: ActHandle): { seen(): boolean; off(): void } {
    let seen = handle.progress() === 'accepted';
    const off = handle.onProgress((progress) => {
      if (progress === 'accepted') seen = true;
    });
    return { seen: () => seen, off };
  }

  /** The outcome, or `pending` at `deadline` once a copy of the act went out (one never sent waits for the link's hold). */
  function bounded(handle: ActHandle, deadline: number): Promise<ActOutcome | 'pending'> {
    return new Promise((resolve) => {
      let off = () => {};
      const timer = setTimeout(() => {
        if (handle.progress() !== 'waiting') return resolve('pending');
        off = handle.onProgress((progress) => {
          if (progress !== 'waiting') resolve('pending');
        });
      }, Math.max(0, deadline - now()));
      void handle.outcome.then((outcome) => {
        clearTimeout(timer);
        off();
        resolve(outcome);
      });
    });
  }

  /** RW6: with `pending`, the bound only calls it, and the answer is the act's end, however late. */
  async function settle(link: RemoteLink, name: CommandName, handle: ActHandle, deadline: number, what: string, pending?: () => void): Promise<CommandResult<CommandName>> {
    const outcome = await bounded(handle, deadline);
    if (outcome !== 'pending') return outcomeAsResult(name, link.name, outcome);
    deps.log(`lane B: ${name} on ${link.name}/${what} (${handle.opId}) unconfirmed at the pending bound; still querying`);
    void handle.outcome.then((late) => deps.log(`lane B: ${name} on ${link.name}/${what} (${handle.opId}) settled late: ${late.state}${'reason' in late ? ` ${late.reason}` : ''}`));
    if (pending === undefined) return pendingResult(name, link.name);
    pending();
    return outcomeAsResult(name, link.name, await handle.outcome);
  }

  // RW6: the ends of the sends, Stops and (RW9 F3) saves answered pending, by the name each answer gave; a window asks at once, so only the last ones are kept
  const ends = new Map<string, Promise<CommandResult<CommandName>>>();

  /**
   * RW9 F3: a file's save: one operation, asked about until its end is known, so a lost answer is never a second save. It
   * goes on the channel it was pressed on or not at all: the person may let the text go before there is another.
   */
  const save = (link: RemoteLink, name: 'files.write' | 'files.writeOutside' | 'folder.write', fields: Fields) =>
    answered(link, name, (pending) => saveAcross(link, name, fields, () => machineAct(link, name, fields, now() + timing.sendPendingMs, { pending, atOnce: true }), now, timing.sendPendingMs, pending));

  /** A send, a Stop or a save answered at its end, or at the pending bound with the name its end is asked by (`outcome`). */
  function answered(link: RemoteLink, name: CommandName, act: (pending: () => void) => Promise<CommandResult<CommandName>>): Promise<CommandResult<CommandName>> {
    return new Promise((resolve) => {
      const end: Promise<CommandResult<CommandName>> = act(() => {
        const asked = randomUUID();
        ends.set(asked, end);
        if (ends.size > ENDS_KEPT) ends.delete(ends.keys().next().value!);
        resolve(pendingResult(name, link.name, asked));
      }).catch((error: Error) => {
        deps.log(`lane B: ${name} for ${link.name} failed: ${error.message}`);
        return failure('internal', error.message);
      });
      void end.then(resolve);
    });
  }

  /**
   * A `machine` act: placed by its args, no session, no context. A ready resume subscribes an idle session at once. P5 O7
   * M5c: one that names what only its channel holds goes `oneChannel`; one whose work outlasts the pending bound is answered
   * up to `answerMs` past it (its command's budget on the machine).
   */
  async function machineAct(link: RemoteLink, name: CommandName, fields: Fields, deadline: number, options: MachineActOptions = {}): Promise<CommandResult<CommandName>> {
    const handle = link.act({
      action: name,
      args: fields,
      executor: 'machine',
      sendBy: options.sendBy ?? deadline,
      ...(LATE_ACTS.has(name) && { late: true as const }),
      ...(options.oneChannel === true ? { oneChannel: true as const } : {}),
      ...(options.atOnce === true ? { atOnce: true as const } : {}),
      ...(STEPPED_UP.has(name) ? { stepUp: 'required' as const } : {}),
      ...(requiredBy(name, fields) === undefined ? {} : { requires: requiredBy(name, fields) }), // judged at each transmission
    });
    options.onHandle?.(handle);
    const result = await settle(link, name, handle, deadline + (options.answerMs ?? 0), String(fields.appSessionId ?? fields.artifactId ?? ''), options.pending);
    if (name === 'session.acquire' && result.ok && record(result.value)?.status === 'ready') machines.get(link.machine)?.lanes.get(String(fields.appSessionId))?.session.kick();
    return result;
  }

  /** `files.upload` in parts, after any upload to the same session before it (P5 O7 M4, "Uploads in parts"). */
  function upload(link: RemoteLink, fields: Fields): Promise<CommandResult<CommandName>> {
    const input = fields as unknown as FilesUploadInput;
    const key = `${link.machine}\n${input.appSessionId}`;
    const before = uploads.get(key) ?? Promise.resolve();
    // Watch even while queued. A long break releases the draft, but a slow
    // part is not a pending message: wait for its ledger, not a wall clock.
    const interrupted = () => failure('host_unavailable', `The link to ${link.name} dropped. Send again.`);
    // The displayed “up” lasts only two seconds. During a known loss,
    // the rest of the five-second transfer grace still belongs to this file.
    if (link.ended() !== null || (link.state() !== 'up' && link.channelLostAt?.() == null)) return Promise.resolve(interrupted());
    const grace = transferGrace(link, now);
    const run = before.then(() => uploadInParts(input, {
      part: async (args) => {
        while (grace.away && !grace.expired) await grace.wait();
        if (grace.expired) return interrupted();
        const handle = link.act({ action: 'files.upload', args, executor: 'machine', atOnce: true });
        const answer = await Promise.race([handle.outcome, grace.cut]);
        return answer === null || grace.expired ? interrupted() : outcomeAsResult('files.upload', link.name, answer);
      },
      progress: (file, name, sent, parts) => deps.emit(link.machine, 'remote.upload', { appSessionId: input.appSessionId, file, name, sent, parts }),
    })).finally(grace.close);
    const settled = run.then(
      () => {},
      () => {},
    );
    uploads.set(key, settled);
    void settled.then(() => {
      if (uploads.get(key) === settled) uploads.delete(key);
    });
    return run;
  }

  /** RW10 G2: when what a press would start must have reached its machine: after that it starts nothing. */
  const startsBy = (deadline: number, pressedAt: number) => Math.min(deadline, pressedAt + GRACE_MS);

  /** The session resumed and its live context, or why not. `pressed`: a setting's, on the conversation it was pressed on. */
  async function resumed(link: RemoteLink, app: string, lane: Lane, deadline: number, wakes: Wakes): Promise<Context | CommandResult<CommandName>> {
    const not = (why: string, issues?: unknown) => failure('host_unavailable', notPressedWords(wakes.name, why), issues);
    if (lane.acquiring === null) {
      const { sendBy = deadline } = wakes;
      const host = wakes.name === 'session.addDirectory' ? ENGINE_ADD_DIRECTORY_CAPABILITY : REMOTE_NEEDS[wakes.name] === COMPOSER_ACTS_CAPABILITY ? ENGINE_COMPOSER_ACTS_CAPABILITY : undefined;
      const pressed = wakes.pressed && host ? { ...wakes.pressed, host } : wakes.pressed;
      const acquiring = machineAct(link, 'session.acquire', { appSessionId: app, reason: 'send', ...(pressed && { pressed }) }, deadline, { sendBy, ...(host && { atOnce: true }) }); // RW6: nothing is started later for a message that then doesn't go
      lane.acquiring = acquiring;
      void acquiring.then(() => {
        if (lane.acquiring === acquiring) lane.acquiring = null;
      });
    }
    const acquired = await lane.acquiring;
    // a resume not known to have ended in time sent nothing, whatever becomes of the resume
    if (!acquired.ok) return acquired.error.code === 'timeout' ? not(`${link.name} didn’t resume the session in time`) : wakes.pressed === undefined ? acquired : notStarted(link, wakes.name, acquired.error);
    const status = record(acquired.value)?.status;
    if (status !== 'ready') return wakes.pressed === undefined ? failure('internal', `${link.name} couldn’t resume the session (${String(status)}); nothing was sent`, { refusal: status }) : failure('internal', notPressedWords(wakes.name, wakingWords(undeliveredWhy(status), link.name)), { refusal: status });
    const context = await lane.session.whenContext(deadline, now);
    return context ?? not(`${link.name} didn’t resume the session in time`);
  }

  /** RW10 G2: the machine is older than `pressed`: it would start a session whatever became of what was pressed. */
  const cantCheck = (link: RemoteLink) => link.peerCapabilities() !== null && !peerLists(link, PRESSED_WAKES_CAPABILITY);
  const unchecked = (link: RemoteLink, name: CommandName) => failure('internal', notPressedWords(name, refusalReason(name, link.name, 'not-offered')), { refusal: 'not-offered' });

  /** RW10 G2: a start its machine refused, in the words of what was pressed. */
  function notStarted(link: RemoteLink, name: CommandName, error: { code: IpcErrorCode; message: string; issues?: unknown }): CommandResult<CommandName> {
    const refusal = (error.issues as { refusal?: unknown } | undefined)?.refusal;
    if (typeof refusal !== 'string') return failure(error.code, error.message, error.issues);
    const why = isWakingWhy(refusal) ? wakingWords(refusal, link.name) : refusalReason('session.acquire', link.name, refusal);
    return failure(error.code, notPressedWords(name, why), { refusal });
  }

  /**
   * RW10 G2: a person's Send to a session with no launch: one operation, which wakes it and hands the words over, or says
   * why not. Null: the machine is older than that, so it is started first and the words follow.
   */
  async function wakingSend(link: RemoteLink, lane: Lane, name: CommandName, fields: Fields, deadline: number, by: ActedBy): Promise<CommandResult<CommandName> | null> {
    const { attempt } = by;
    const app = lane.session.state.app;
    const conversation = attempt?.conversation ?? lane.session.state.record?.engineSessionId ?? null;
    if (cantCheck(link) || conversation === null) return null;
    if (attempt !== undefined && !attempt.open()) return takenBack(name, link.name);
    const pressedAt = attempt?.pressedAt ?? by.pressedAt ?? now();
    if (now() >= startsBy(deadline, pressedAt)) return tooLate(link, name);
    const handle = link.act({
      action: WAKING_SEND,
      args: { appSessionId: app, conversation, content: fields.content, ...(fields.uploads !== undefined && { uploads: fields.uploads }), ...(attempt?.resume && { resume: true as const }), ...(name === 'session.steer' && { steer: (fields.priority ?? 'now') as 'now' | 'next' }) },
      executor: 'engine-host',
      sendBy: startsBy(deadline, pressedAt),
      pressedAt,
      requires: PRESSED_WAKES_CAPABILITY,
      ...attempt?.hooks(WAKING_SEND),
    });
    attempt?.made(handle);
    const result = await settle(link, WAKING_SEND, handle, deadline, app, by.pending);
    if (!result.ok) {
      if ((result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'not-offered' && cantCheck(link)) return null; // nothing ran
      return result.error.issues !== undefined && (result.error.issues as { uploads?: unknown }).uploads === undefined && (result.error.issues as { refusal?: unknown }).refusal === 'malformed' && fields.uploads !== undefined
        ? failure('invalid_input', REMOTE_UPLOAD_REFUSED_WORDS, { refusal: 'malformed', uploads: 'refused' })
        : result;
    }
    if (isUndelivered(result.value)) return failure('internal', failureWords(WAKING_SEND, wakingWords(result.value.why, link.name, result.value.said)), { refusal: result.value.why });
    lane.session.kick(); // it runs now: its stream is asked for at once
    return result;
  }

  /** Peers (§9): the standing read, or unknown when it fails or has not answered by `by`. */
  function standingBy(read: Promise<'live' | 'stopped' | 'ended' | 'unknown'>, by: number): Promise<'live' | 'stopped' | 'ended' | 'unknown'> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'unknown'>((resolve) => (timer = setTimeout(() => resolve('unknown'), Math.max(0, by - now()))));
    return Promise.race([read.catch(() => 'unknown' as const), late]).finally(() => clearTimeout(timer));
  }

  /** Peers (§8, §9): why the act's own resume of a thread may not start, or null to start it. */
  async function resumeRefusal(link: RemoteLink, app: string, resume: Resume | undefined, deadline: number): Promise<CommandResult<CommandName> | null> {
    if (resume === undefined) return null;
    if (resume === 'never') return failure('internal', RESUME_REFUSED.notRunning, { refusal: 'not-running' });
    const standing = deps.standing === undefined ? 'unknown' : await standingBy(deps.standing(link.machine, app), deadline - timing.resumeReserveMs);
    if (standing === 'ended' || standing === 'unknown') return failure('internal', RESUME_REFUSED[standing], { standing });
    return null;
  }

  /** RW1: the refusal of a bound Stop whose launch or turn this device has seen go. */
  function staleStop(link: RemoteLink): CommandResult<CommandName> {
    return failure('internal', failureWords('session.interrupt', `the turn you stopped had already ended on ${link.name}`), { refusal: STALE_STOP });
  }

  /**
   * RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"; Process
   * ownership, Compatibility): the live context a Stop is
   * sealed with, or why it is not sent. A Stop never resumes a session (nothing runs to stop): a launch on its way to
   * `ready` is waited for, as before, and none is refused `not-live`. A Stop `presented` with the launch and turn its window
   * showed is refused `stale-stop` once this device has seen either go (a successor launch, the turn's end or a later
   * turn), `no-turn` when no turn was open (no turn to bind it to; never read as "whatever runs now"), and `not-offered`
   * where the current channel's endpoint does not take the binding (TURN_BOUND_STOP_CAPABILITY): never sent unbound in its
   * place. What goes carries the binding to the engine host, which checks the launch and the exact turn at its claim and
   * again at its write, so one that gave way after this check, or while the act waited for a channel, is not stopped.
   */
  async function stopContext(link: RemoteLink, lane: Lane, presented: PresentedStop | undefined, deadline: number): Promise<Context | CommandResult<CommandName>> {
    let context = lane.session.context();
    if (context === null && lane.session.launching()) {
      context = await lane.session.whenContext(deadline, now);
      if (context === null) return failure('host_unavailable', `Not sent: ${link.name} didn’t resume the session in time`);
    }
    if (context === null) return presented === undefined ? failure('internal', failureWords('session.interrupt', `the session isn’t running on ${link.name}`), { refusal: 'not-live' }) : staleStop(link);
    if (presented === undefined) return context; // the unbound Stop, as before
    if (presented.launchId !== context.launchId) return staleStop(link);
    if (presented.turnId === null) return noTurnYet(link);
    if (presented.turnId !== lane.session.turnId()) return staleStop(link);
    if (link.peerCapabilities() !== null && !peerLists(link, TURN_BOUND_STOP_CAPABILITY)) return refusalResult('session.interrupt', link.name, 'not-offered');
    return context;
  }

  function noTurnYet(link: RemoteLink): CommandResult<CommandName> {
    return failure('internal', failureWords('session.interrupt', `no turn had started on ${link.name} when you pressed Stop`), { refusal: 'no-turn' });
  }

  function requestChanged(link: RemoteLink): CommandResult<CommandName> {
    return failure('internal', `Not answered: the request changed on ${link.name}. Review the current request.`, { refusal: 'request-changed' });
  }

  /** RW10 G2: what was pressed belonged to a launch before the one that runs. */
  function startedAgain(link: RemoteLink, name: CommandName): CommandResult<CommandName> {
    return failure('internal', notPressedWords(name, STARTED_AGAIN(link.name)), { refusal: 'context' });
  }
  /** Its machine says the launch is gone; whether another took its place this Mac may not have heard yet. */
  function launchGone(link: RemoteLink, lane: Lane, name: CommandName, launchId: string): CommandResult<CommandName> {
    const now = lane.session.context();
    return now !== null && now.launchId !== launchId ? startedAgain(link, name) : failure('internal', notPressedWords(name, ENDED_SINCE(link.name)), { refusal: 'context' });
  }
  /** A message that waited too long to start anything: behind another, or for its machine. */
  function tooLate(link: RemoteLink, name: CommandName): CommandResult<CommandName> {
    return failure('host_unavailable', notPressedWords(name, `the session isn’t running on ${link.name}. Send it again to start it`), { refusal: 'late' });
  }

  /** Where the conversation stood in the window that was pressed; null: its machine doesn't say, or the window hasn't all of it. */
  function pointShown(link: RemoteLink, app: string, { rows }: Shown): { name: string; mark: string } | null {
    return rows == null ? null : (deps.stated?.atLast(link.machine, app, (row) => (row === null ? rows.length === 0 : rows.includes(row))) ?? null);
  }

  /** RW10 G2: a window starts a session there (Load now, a chip, an edit's resend): only on what it was pressed on. */
  async function acquire(link: RemoteLink, fields: Fields, view: Shown | undefined, deadline: number, pressedAt = now()): Promise<CommandResult<CommandName>> {
    const answer = await acquired(link, fields, view, deadline, pressedAt);
    // what the window does next, a chip's change or an edit's resend, was pressed then too
    return answer.ok && link.stoodSince?.(pressedAt) === false ? failure('host_unavailable', `${AWAY_MEANWHILE(link.name)}. Try again`, { refusal: 'offline' }) : answer;
  }
  async function acquired(link: RemoteLink, fields: Fields, view: Shown | undefined, deadline: number, pressedAt: number): Promise<CommandResult<CommandName>> {
    const name = 'session.acquire' as const;
    if (view === undefined || view.conversation === null) return failure('internal', notPressedWords(name, NOT_OPEN), { refusal: 'not-open' });
    if (view.launch !== null) {
      // shown running or on its way: that one is waited for, and none is started in its place
      const session = lanesOf(link).get(String(fields.appSessionId))?.session;
      const context = session === undefined ? null : (session.context() ?? (session.launching() ? await session.whenContext(deadline, now) : null));
      if (context === null) return failure('internal', notPressedWords(name, `the session isn’t running on ${link.name}`), { refusal: 'not-live' });
      if (context.launchId !== view.launch) return startedAgain(link, name);
      if (context.engineSessionId !== view.conversation) return failure('internal', notPressedWords(name, wakingWords('moved', link.name)), { refusal: 'moved' });
      return { ok: true, value: { status: 'ready', appSessionId: fields.appSessionId, launched: false, joined: true } } as CommandResult<CommandName>;
    }
    if (cantCheck(link)) return unchecked(link, name);
    // an edit of a message starts it to rewind there
    const point = fields.reason === 'resubmit' ? pointShown(link, String(fields.appSessionId), view) : undefined;
    if (point === null) return failure('internal', notPressedWords(name, WENT_ON(link.name)), { refusal: 'moved' });
    const answer = await machineAct(link, name, { ...fields, pressed: { conversation: view.conversation, ...(point && { point }) } }, deadline, { sendBy: startsBy(deadline, pressedAt) });
    return answer.ok ? answer : notStarted(link, name, answer.error);
  }

  type ActedBy = { pending?: () => void; pressedAt?: number; attempt?: Attempt; client?: ClientRef; /** RW10 G2: what the window it was pressed in showed. */ shown?: Shown };
  /** An engine-host act on the session's live launch, resuming it first when it has none. */
  function engineAct(link: RemoteLink, lane: Lane | null, name: CommandName, asked: Fields, deadline: number, by: ActedBy = {}): Promise<CommandResult<CommandName>> {
    if (name !== 'session.interrupt' && !ANSWER_ACTS.has(name) && name !== 'mods.setSessionOverride' && REMOTE_NEEDS[name] !== COMPOSER_ACTS_CAPABILITY) return engineActOn(link, lane, name, asked, deadline, by, null);
    // RW6: a Stop and an answer wait for no connection: what a person saw as they pressed may not stand a moment later
    const offline = () => outcomeAsResult(name, link.name, { state: 'refused', reason: 'offline' });
    if (link.peerCapabilities() === null) return Promise.resolve(offline());
    return onThisChannel(link, (held) => engineActOn(link, lane, name, asked, deadline, by, held), offline);
  }
  // `held`: a Stop's or an answer's, whether the channel it was pressed on is still the current one
  async function engineActOn(link: RemoteLink, lane: Lane | null, name: CommandName, asked: Fields, deadline: number, by: ActedBy, held: (() => boolean) | null): Promise<CommandResult<CommandName>> {
    const app = lane?.session.state.app ?? String(asked.appSessionId);
    const { pending, attempt } = by;
    const askedAt = now();
    if (!lane && name !== 'session.answer') return failure('internal', `${name}: ${NOT_OPEN}`, { refusal: 'not-open' });
    const pressed = held !== null;
    // the Peers rule is judged here alone and never crosses to the machine; a Stop's binding (RW1) is judged
    // here first and goes with it, for the engine host to judge again (`stopContext`)
    const { resume, presented: shown, ...unbound } = asked as Fields & { resume?: Resume; presented?: PresentedStop };
    let presented = shown;
    if (lane && name === 'session.interrupt' && shown?.message !== undefined) {
      // RW8: Stop pressed on a message on its way means the turn that opens for it, and no other. What it waits here is
      // within the press's own channel (`onThisChannel`), and the context below is judged after it
      const { launchId, message } = shown;
      const turnId = shown.turnId ?? (await lane.session.turnOfMessage(launchId, message, Math.min(deadline, now() + TURN_OPENS_MS), now));
      if (turnId === null) return lane.session.state.status?.launchId === launchId ? noTurnYet(link) : staleStop(link); // its two seconds are all it waits
      presented = { launchId, turnId: turnId as PresentedStop['turnId'] };
    }
    const fields: Fields = name === 'session.interrupt' && presented !== undefined ? { ...unbound, presented } : unbound;
    let context = lane?.session.context() ?? null;
    const resuming = context === null && lane !== null;
    if (lane && name === 'session.interrupt') {
      const stopped = await stopContext(link, lane, presented, deadline);
      if ('ok' in stopped) return stopped;
      context = stopped;
    }
    // RW1 delayed controls. Event ids are assigned to a particular row of a
    // particular launch. Request ids and the same tool/input digest can recur after replacement.
    // No ready launch means there is no known live request: never start a process to answer one.
    const answering = name === 'session.answer';
    const namesMode = answering && namesPlanMode(fields.answer as RequestAnswer); // RW10 G10
    if (answering) {
      if (typeof fields.presentedEventId !== 'string' || !fields.presentedEventId) return failure('invalid_input', 'Not answered: open the request to review it again', { refusal: 'not-presented' });
      if (!lane) {
        // A card can be answered before a tab. Read only the launch on this channel: no transcript
        // or subscription slot, and the time spent learning it counts against the press.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), Math.max(0, deadline - now()))));
        const read = await Promise.race([callOverLink(link, 'session.status', { appSessionId: app }, { oneChannel: true }), late]).finally(() => clearTimeout(timer));
        if (!read || !read.ok) return outcomeAsResult(name, link.name, { state: 'refused', reason: 'offline' });
        const status = read.value as CommandOutput<'session.status'>;
        if (status.process === 'ready' && status.launchId && status.engineSessionId) {
          context = { launchId: status.launchId, engineSessionId: status.engineSessionId };
        }
      }
      if (context === null) return failure('internal', `Not answered: the session isn’t ready on ${link.name}`, { refusal: 'not-live' });
      if (liveEventIdOf(fields.presentedEventId)?.launchId !== context.launchId) return requestChanged(link);
      const peers = link.peerCapabilities();
      if (peers !== null && !peers.includes(namesMode ? RUN_ACTS_CAPABILITY : REQUEST_BOUND_ANSWER_CAPABILITY)) return refusalResult(name, link.name, 'not-offered');
    }
    // RW10 G2: what belongs to a launch goes to the one it was pressed on: with none now it starts nothing, and it touches no
    // successor. A setting starts one only where it was pressed on this conversation shown at rest. A send is the
    // conversation's, whichever launch has it, and a Stop and an answer were held to their launch above.
    const { shown: view } = by;
    // A control goes by the send's wire too (Compact, a relay to an agent), from its window and with no record of a message
    const sends = SENDS.has(name) && (attempt !== undefined || view === undefined);
    const launchBound = !sends && !answering && name !== 'session.interrupt';
    const mayWake = WAKES_AT_REST.has(name) && fields.dryRun !== true;
    const wakes = mayWake && view?.launch === null && view.conversation !== null;
    const gone = () => failure('internal', notPressedWords(name, `the session isn’t running on ${link.name}`), { refusal: 'not-live' });
    if (lane && wakes && context === null && !lane.session.launching() && cantCheck(link)) return unchecked(link, name);
    if (lane && launchBound && context === null && !wakes && !(mayWake && view?.launch != null && lane.session.launching())) return gone();
    // Peers: this act's own resume, refused before it starts; the read of a standing may span a launch another act began
    if (lane && context === null && !lane.session.launching() && lane.acquiring === null) {
      const refusal = await resumeRefusal(link, app, resume, deadline);
      if (refusal !== null) return refusal;
      context = lane.session.context();
    }
    // Peers' own rule was asked of no start but this one's: beside another's it only joins that
    if (lane && context === null && sends && !lane.session.launching() && (resume === undefined || lane.acquiring === null)) {
      const sent = await wakingSend(link, lane, name, fields, deadline, by);
      if (sent !== null) return sent;
      context = lane.session.context();
    }
    if (context === null) {
      if (!lane) return gone();
      if (sends && !lane.session.launching() && now() >= startsBy(deadline, attempt?.pressedAt ?? by.pressedAt ?? now())) return tooLate(link, name);
      // A launch already on its way is waited for; one that ended (its row kept, `exited`) or none is resumed first.
      const pressedAt = attempt?.pressedAt ?? by.pressedAt ?? now();
      const point = REWIND_ACTS.has(name) && view !== undefined ? pointShown(link, app, view) : null;
      if (point === null && !sends && REWIND_ACTS.has(name)) return failure('internal', notPressedWords(name, WENT_ON(link.name)), { refusal: 'moved' });
      const resumedTo = lane.session.launching()
        ? ((await lane.session.whenContext(deadline, now)) ?? failure('host_unavailable', notPressedWords(name, `${link.name} didn’t resume the session in time`)))
        : await resumed(link, app, lane, deadline, { name, sendBy: startsBy(deadline, pressedAt), ...(!sends && { pressed: { conversation: view!.conversation!, ...(point !== null && { point }) } }) });
      if ('ok' in resumedTo) return resumedTo;
      context = resumedTo;
    }
    if (launchBound && view === undefined) return failure('internal', notPressedWords(name, NOT_OPEN), { refusal: 'not-open' });
    if (launchBound && (view!.launch !== null ? view!.launch !== context.launchId : !wakes)) return startedAgain(link, name);
    // `/clear` changes the conversation and keeps the process
    if (launchBound && view!.conversation !== null && view!.conversation !== context.engineSessionId) return failure('internal', notPressedWords(name, wakingWords('moved', link.name)), { refusal: 'moved' });
    if (name === 'session.rewindFiles' && fields.dryRun !== true) {
      // its engine has no word for a conversation that went on; a rewind of the conversation is refused by the engine itself
      if (cantCheck(link)) return unchecked(link, name);
      const point = pointShown(link, app, view!);
      if (point === null) return failure('internal', notPressedWords(name, WENT_ON(link.name)), { refusal: 'moved' });
      fields.point = point;
    }
    let requestDigest: NonNullable<ReturnType<typeof requestDigestOf>> | undefined;
    /** The request read from its machine, for its digest: what a machine older than PRESSED_WAKES_CAPABILITY compares. */
    const digested = async (): Promise<CommandResult<CommandName> | null> => {
      const read = await dispatchOverLink(link, 'session.pendingRequest', { appSessionId: app, requestId: fields.requestId });
      if (!read.ok) return read;
      const event = (read.value as { event: SessionEvent | null }).event;
      if (event === null) return { ok: true, value: { outcome: 'not_pending' } } as CommandResult<CommandName>;
      // The read spans a round trip. Do not rebind to the newly current event or launch.
      const current = lane ? lane.session.context() : context; // no stream: the host checks this same launch at the claim
      if (event.id !== fields.presentedEventId || current?.launchId !== context!.launchId || current.engineSessionId !== context!.engineSessionId) {
        return requestChanged(link);
      }
      const digest = requestDigestOf(app, event);
      if (digest === null || digest.request !== fields.requestId) return failure('internal', `${name}: the request on ${link.name} has no digest to answer it by`);
      requestDigest = digest;
      return null;
    };
    // RW10 G2: the event the card showed names the request, exactly, and the machine compares it: nothing is read first
    const atOnce = answering && peerLists(link, PRESSED_WAKES_CAPABILITY);
    if (answering && !atOnce) {
      const not = await digested();
      if (not !== null) return not;
    }
    // One bound from the act's turn: what the resume (or the request's read) spent is not given back, so an act made at
    // the deadline is not made, and one made before it goes out by it or not at all (`sendBy`: no outbox, A4).
    if (now() >= deadline) return resuming ? failure('host_unavailable', `Not sent: ${link.name} didn’t resume the session in time`) : outcomeAsResult(name, link.name, { state: 'refused', reason: 'offline' });
    // P5 O7 M8: a send's uploads only to an endpoint that reads them. A channel current now that lists none takes the
    // mention alone; with none current (m8-3's task review, D) the act carries them and `requires` the capability, so the
    // channel it goes on judges it, and one an older peer refused as not offered (nothing ran) goes again without them;
    // a not-offered from a peer that lists the capability is the send's own error.
    const uploads = name === 'session.send' && fields.uploads !== undefined;
    const blocks = uploads && (link.peerCapabilities() === null || peerLists(link, 'rl2.upload-blocks'));
    if (uploads && !blocks) deps.log(`lane B: session.send on ${link.name}/${app}: its endpoint lists no rl2.upload-blocks; the uploads go as their mentions alone`);
    const since = lane?.session.openings() ?? 0; // the opening the act is made under: a receipt heard after a later one is asked of the machine
    // U9: judged at each transmission, as the uploads' capability is; RW1: a bound Stop's, so a channel's
    // older endpoint after a reconnect or a rollback refuses it `not-offered` rather than run it unbound
    const bound = name === 'session.interrupt' && presented !== undefined;
    const needs = bound ? TURN_BOUND_STOP_CAPABILITY : namesMode ? RUN_ACTS_CAPABILITY : answering ? REQUEST_BOUND_ANSWER_CAPABILITY : fields.point !== undefined ? PRESSED_WAKES_CAPABILITY : REMOTE_NEEDS[name];
    const make = async (args: Fields, requires: boolean) => {
      if (attempt !== undefined && !attempt.open()) return takenBack(name, link.name); // Cancel, or its time ran out while it waited
      if (held !== null && !held()) return outcomeAsResult(name, link.name, { state: 'refused', reason: 'offline' });
      const kept = pressed && (answering || name === 'session.interrupt') ? deps.record?.(name, link.machine, app, answering ? { request: String(fields.requestId), appearance: String(fields.presentedEventId) } : null, by.client ?? null) : undefined;
      const pressedAt = attempt?.pressedAt ?? by.pressedAt ?? (now() > askedAt ? askedAt : undefined); // what it waited for here isn't given back
      // a message's record holds it to its time itself, and gives its files the time they move (../intents/book.ts)
      const handle = link.act({ action: name, session: app, ...(attempt !== undefined && { late: true as const }), context: { lane: 'B', ...context }, args, executor: MACHINE_ACTS.has(name) ? 'machine' : 'engine-host', sendBy: pressed && needs !== COMPOSER_ACTS_CAPABILITY ? Math.min(deadline, now() + PRESSED_WAITS_MS) : deadline, ...(pressed && { atOnce: true as const }), ...(pressedAt !== undefined && { pressedAt }), ...(attempt?.hooks(name) ?? kept?.hooks), ...(requestDigest !== undefined && { requestDigest }), ...(requires ? { requires: 'rl2.upload-blocks' } : needs !== undefined ? { requires: needs } : {}) });
      attempt?.made(handle);
      if (kept !== undefined) void handle.outcome.then((outcome) => kept.ended(outcome, link.name));
      const accepted = acceptance(handle);
      // RW1: an answer stays out to its outcome, however late the ledger gives it: the window bounds its own wait and shows
      // the answer unconfirmed (the renderer's stores/attention.ts), and only this result can settle what it shows
      const result = answering ? outcomeAsResult(name, link.name, await handle.outcome) : await settle(link, name, handle, deadline, app, pending);
      accepted.off();
      // U4b (decision 14): the endpoint accepted it and the engine host then refused it `unavailable`, which a host has no
      // handler for: an earlier host still serving the session; the endpoint's own `unavailable` comes in place of the `ack`
      const refused = result.ok ? null : (result.error.issues as { refusal?: unknown } | undefined)?.refusal;
      if (answering && accepted.seen() && (refused === 'unavailable' || refused === 'malformed')) {
        return failure('host_unavailable', `Not answered: the session host on ${link.name} couldn’t check this request. Check its MAWS version.`, { refusal: 'host-older' });
      }
      // RW1: likewise a bound Stop the endpoint accepted and then would not hand to its engine host, which
      // does not check the binding (`unavailable`), or that an older engine host refused for the field (`malformed`)
      const older = ((name === 'session.steer.sendNow' || needs === COMPOSER_ACTS_CAPABILITY) && refused === 'unavailable') || (bound && (refused === 'unavailable' || refused === 'malformed'));
      return older && accepted.seen() ? refusalResult(name, link.name, 'host-older') : result;
    };
    let result = await make(blocks || !uploads ? fields : withoutUploads(fields), blocks);
    const refusedAs = (of: CommandResult<CommandName>) => (of.ok ? null : (of.error.issues as { refusal?: unknown } | undefined)?.refusal);
    let refusal = refusedAs(result);
    if (atOnce && refusal === 'digest-mismatch') {
      // it changed; or the session's host is older than its endpoint, and compares the digest it was not given
      const not = await digested();
      if (not !== null) return not;
      result = await make(fields, false);
      refusal = refusedAs(result);
    }
    // RW10 G2: the launch it was sealed for ended on the way, and nothing ran. A send is the conversation's.
    if (lane && sends && refusal === 'context' && (attempt === undefined || attempt.open())) {
      const refused = resume === 'never' ? null : await resumeRefusal(link, app, resume, deadline);
      const sent = refused ?? (resume === 'never' ? null : await wakingSend(link, lane, name, fields, deadline, by));
      if (sent !== null) return sent;
    }
    if (name === 'session.memoryAppend' && refusal === 'grade' && record(fields.target)?.kind === 'user') return failure('internal', `Not saved: you need to own this session and administer ${link.name} to change user memory`, { refusal });
    if (answering && refusal === 'grade' && managesSession(fields.answer as RequestAnswer)) return failure('internal', 'Not answered: only the session’s owners can do that', { refusal });
    if (lane && launchBound && refusal === 'context') return launchGone(link, lane, name, context.launchId);
    // RW1: a bound Stop the engine host refused at its claim (`context`) or a step of its stop (`stale-stop`), after this
    // device's check: nothing written to the engine, the turn not known to have ended (`unconfirmedStop`)
    if (bound && (refusal === 'context' || refusal === STALE_STOP)) return unconfirmedStop(link.name, refusal);
    // RW1: the request was sent again under a new event id after the read above: refused at the engine host's claim, or
    // found at its write, which says `not_pending` as it does for one answered elsewhere, so the request is read once more
    if (answering && refusal === 'digest-mismatch') return requestChanged(link);
    if (answering && result.ok && record(result.value)?.outcome === 'not_pending') {
      const again = await dispatchOverLink(link, 'session.pendingRequest', { appSessionId: app, requestId: fields.requestId });
      const event = again.ok ? (again.value as { event: SessionEvent | null }).event : null;
      if (event !== null && event.id !== fields.presentedEventId) return requestChanged(link);
    }
    // m8-3 review round 2: only when the channel it went on lists no `rl2.upload-blocks`; any other not-offered is the send's error
    if (blocks && refusal === 'not-offered' && link.peerCapabilities() !== null && !peerLists(link, 'rl2.upload-blocks') && now() < deadline) {
      deps.log(`lane B: session.send on ${link.name}/${app}: the channel it went on lists no rl2.upload-blocks; sent again with the uploads as their mentions alone`);
      result = await make(withoutUploads(fields), false);
    } else if (blocks && refusal === 'malformed') return failure('invalid_input', REMOTE_UPLOAD_REFUSED_WORDS, { refusal: 'malformed', uploads: 'refused' });
    const opId = result.ok && OPERATIONS.has(name) ? record(result.value)?.opId : undefined;
    if (typeof opId === 'string') lane?.session.awaitOperation(opId, name as OperationCommand, since);
    return result;
  }

  /**
   * P5 O7 M8: `fs.tasks` naming its session; `fs.unfollow` for a named agent, the session-wide one (m8-3's task review)
   * as one per agent this device follows there, since the machine stops every client's follows for it; each a call.
   */
  async function targeted(link: RemoteLink, name: CommandName, fields: Fields, ctx: MainContext): Promise<CommandResult<CommandName>> {
    const app = String(fields.appSessionId);
    const of = () => {
      const bySession = follows.get(link) ?? new Map<string, Follows>();
      follows.set(link, bySession);
      const held = bySession.get(app) ?? { followed: new Set<string>(), reading: new Map<Promise<unknown>, string>() };
      bySession.set(app, held);
      return held;
    };
    if (name === 'fs.agentEvents') {
      const reading = dispatchOverLink(link, name, fields, ctx.session);
      const agentId = typeof fields.agentId === 'string' ? fields.agentId : null;
      if (agentId !== null) of().reading.set(reading, agentId);
      const result = await reading;
      of().reading.delete(reading);
      // the remote drill-in (2026-11-06): an answer past the channel's bound was refused after the machine took the hold
      const tooLarge = !result.ok && (result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'too-large';
      if ((result.ok || tooLarge) && agentId !== null) of().followed.add(agentId);
      if (tooLarge) return failure('internal', AGENT_TOO_LARGE(link.name), { refusal: 'too-large' });
      return result;
    }
    if (name === 'fs.unfollow') {
      let agents: string[];
      if (typeof fields.agentId === 'string') agents = [fields.agentId];
      else {
        // m8-3 review round 2: a read still out may hold its follow already (the machine takes the hold before it
        // answers), so the reads made before this one are waited for and their agents let go of too, answered or not
        const out = [...of().reading];
        await Promise.allSettled(out.map(([reading]) => reading));
        // each is possibly followed from here, kept until its own unfollow succeeds (m8-3 review round 3)
        for (const [, agentId] of out) of().followed.add(agentId);
        agents = [...of().followed];
      }
      for (const agentId of agents) {
        const result = await dispatchOverLink(link, name, { appSessionId: app, agentId });
        if (!result.ok) return result;
        of().followed.delete(agentId);
      }
      return { ok: true, value: undefined } as CommandResult<CommandName>;
    }
    const listId = String(fields.listId);
    const session = typeof fields.appSessionId === 'string' ? fields.appSessionId : (ctx.session ?? [...lanesOf(link).values()].find((lane) => lane.session.taskList() === listId)?.session.state.app);
    if (session === undefined) return failure('internal', `fs.tasks: no open session on ${link.name} has the task list ${listId}`, { refusal: 'no-target' });
    return dispatchOverLink(link, name, { ...fields, appSessionId: session });
  }


  /** The session's sends, one at a time: the next act is made only at the one before's answer. */
  async function pump(link: RemoteLink, lane: Lane): Promise<void> {
    if (lane.sending) return;
    lane.sending = true;
    try {
      for (let head = lane.sends[0]; head !== undefined; head = lane.sends[0]) {
        lane.session.state.sends = lane.sends.length - 1;
        const { name, fields, pressedAt, attempt, shown } = head;
        // RW6: one taken back while it waited its turn is passed over
        if (attempt !== undefined && !attempt.open()) head.resolve(takenBack(name, link.name));
        else head.resolve(await answered(link, name, (pending) => engineAct(link, lane, name, fields, now() + timing.sendPendingMs, { pending, pressedAt, attempt, shown })));
        lane.sends.shift();
      }
    } finally {
      lane.sending = false;
      lane.session.state.sends = 0;
      forget(link.machine, lane.session.state.app, lane);
    }
  }

  function send(link: RemoteLink, lane: Lane, name: CommandName, fields: Fields, attempt?: Attempt, shown?: Shown): Promise<CommandResult<CommandName>> {
    if (lane.sends.length - (lane.sending ? 1 : 0) >= timing.sendQueueMax) return Promise.resolve(failure('internal', `${name}: too many messages waiting for ${link.name}`, { refusal: 'busy' }));
    return new Promise((resolve) => {
      lane.sends.push({ name, fields, pressedAt: now(), attempt, shown, resolve });
      void pump(link, lane);
    });
  }

  // ---- The substitutes -------------------------------------------------------------------------------------------------------

  /**
   * `engine.models` with no route (the UX wave, obs 4: a New chat aimed at the machine, whose spawn names none and starts
   * on the machine's default): the machine's own answer, from its cache for that route, on an endpoint that lists the read;
   * an older one's is refused `not-offered`, never another route's list. With a route: a live session's list on the
   * machine, the one in the asked directory first, else the built-in list.
   */
  async function models(link: RemoteLink, fields: Fields): Promise<CommandResult<CommandName>> {
    if (fields.route === undefined && fields.gateway === undefined) {
      const peers = link.peerCapabilities();
      if (peers === null) return failure('host_unavailable', `engine.models: machine ${link.name} is not reachable`);
      if (!peers.includes(ENGINE_MODELS_CAPABILITY)) return refusalResult('engine.models', link.name, 'not-offered');
      return callOverLink(link, 'engine.models', fields, { oneChannel: true });
    }
    const live = [...lanesOf(link).values()].filter((lane) => lane.session.context() !== null);
    const directory = (lane: Lane) => [lane.session.state.status?.cwd, lane.session.state.record?.directory];
    const chosen = live.find((lane) => fields.cwd !== undefined && directory(lane).includes(fields.cwd)) ?? live[0];
    if (chosen !== undefined) {
      const read = await dispatchOverLink(link, 'session.listModels', { appSessionId: chosen.session.state.app });
      const listed = read.ok ? record(read.value)?.models : undefined;
      if (Array.isArray(listed)) return validateCommandOutput('engine.models', { models: listed, source: 'live', at: new Date(now()).toISOString() }) as CommandResult<CommandName>;
      deps.log(`lane B: engine.models on ${link.name}: session.listModels of ${chosen.session.state.app} didn’t answer; the built-in list`);
    }
    return { ok: true, value: { models: [...BUILTIN_MODELS], source: 'builtin', at: null } } as CommandResult<CommandName>;
  }

  /**
   * A history read the machine refused `grade` while the session opens there, which a read again a moment later passes.
   * The machine's endpoint answers `grade` to every reader, the session's spawner included, while it can't place a session
   * whose engine has not reported its id yet (src/endpoint/targets.ts, `laneB`), and while it holds sminos's first record
   * of it early, the record seen and not yet decided on (src/endpoint/rl10/members.ts, `#firstSight`). A pane opened on a
   * session just started there meets either; its first read refused for good, the pane read "Couldn’t load this
   * conversation" and drew no turn (e2e:remote's "its turn in A's pane", 2026-12-04 to 07). So a refused history read is
   * asked again on the record read's steps (./remote-session.ts), while a tab here holds the session, its stream has not
   * ended (the record read's ladder spent, or the stream's own refused past its steps, or for any other reason) and its
   * record read was not refused as the person's own grade (board #525's `readRefused`, said at once there).
   */
  function refusedWhileOpening(link: RemoteLink, app: string, answer: CommandResult<CommandName>): boolean {
    if (answer.ok || (answer.error.issues as { refusal?: unknown } | undefined)?.refusal !== 'grade') return false;
    const held = machines.get(link.machine);
    const lane = held?.link === link ? held.lanes.get(app) : undefined;
    if (lane === undefined || !lane.open || !lane.session.running) return false;
    return lane.session.state.readRefused !== true && lane.session.state.ended === null;
  }

  /** The next try of a read, after its wait or on the next channel, or (false) once the link is down or nobody wants it. */
  function tryAgain(link: RemoteLink, wanted: () => boolean, wait: (run: () => void) => void): Promise<boolean> {
    return new Promise((resolve) => {
      const settle = (again: boolean) => {
        off();
        resolve(again && wanted());
      };
      const off = link.onState((state) => void (state !== 'up' && settle(false)));
      wait(() => settle(true));
    });
  }
  /** The session's lane under `link`, if a tab made one. */
  const laneNow = (link: RemoteLink, app: string): Lane | undefined => (machines.get(link.machine)?.link === link ? machines.get(link.machine)!.lanes.get(app) : undefined);

  /**
   * RW4: a session's history in its turn. A `newest` window the link failed to carry (`host_unavailable`, `timeout`) while
   * it still reads up, as a brief change of network leaves it, is read again on a backoff, at the next channel or at an
   * answered probe; one the machine refused while the session opens there, on the record read's steps. Any other answer
   * stands, as the last failure does once the steps are spent. A read whose tab let the session go meanwhile is made no
   * more, and one the link's loss cut short in the machine's refusal is answered as that loss, which the window asks again
   * after: the refusal may have been the opening's alone.
   */
  async function readHistory(link: RemoteLink, app: string, read: () => Promise<CommandResult<CommandName>>, newest: boolean): Promise<CommandResult<CommandName>> {
    const owner = ownerOf(link);
    const first = () => shown(link.machine, app);
    let held: Lane | undefined; // the open lane it is read for: none for a view no tab holds
    const mark = owner.mark();
    const wanted = () => {
      if (owner.closedSince(mark, app)) return false; // its access went meanwhile
      const lane = laneNow(link, app);
      if (lane?.open === true) held ??= lane;
      return held === undefined ? deps.remote(link.machine) === link : lane === held && held.open;
    };
    wanted();
    if (newest) await owner.turn(first());
    if (!wanted()) return failure('host_unavailable', `session.events: ${NOT_OPEN}`, { refusal: 'not-open' });
    const retry = owner.retry({ backoffMs: HISTORY_RETRY_MS, first });
    let answer = await read();
    let opening = 0;
    for (let failed = 0; ; ) {
      if (opening < timing.recordRetryMs.length && refusedWhileOpening(link, app, answer)) {
        const delay = timing.recordRetryMs[opening++];
        deps.log(`lane B: session.events of ${link.name}/${app} refused grade while the session opens there; read again in ${delay} ms`);
        if (!(await tryAgain(link, wanted, (run) => retry.after(delay, run)))) {
          if (link.state() !== 'up' && refusedWhileOpening(link, app, answer)) answer = refusalError('session.events', link.name, { code: 'offline' });
          break;
        }
        if (!refusedWhileOpening(link, app, answer)) break; // the machine said the person can't read it
      } else if (newest && failed < HISTORY_RETRIES && link.state() === 'up' && uncarried(answer)) {
        failed += 1;
        if (!(await tryAgain(link, wanted, (run) => retry.later(run)))) break;
      } else break;
      answer = await read();
    }
    retry.stop();
    return answer;
  }

  /** RW5: the session's open lane, waited for a moment: a window can ask for a tab before main has read its tabs. */
  async function laneOpened(link: RemoteLink, app: string): Promise<Lane | undefined> {
    for (let waited = 0; ; waited += LANE_POLL_MS) {
      const lane = laneNow(link, app);
      if (lane?.open === true || waited >= LANE_WAIT_MS) return lane?.open === true ? lane : undefined;
      await new Promise((resolve) => setTimeout(resolve, LANE_POLL_MS));
    }
  }

  function lossOf(session: RemoteSession | undefined, fields: Fields) {
    return session?.lossOf(basisOf(String(fields.appSessionId), { launchId: String(fields.launchId), build: typeof fields.build === 'string' ? fields.build : null }));
  }

  /**
   * RW5: whole events of the launch a window opened, a page the channel carries at a time (what alone passes one is left
   * out, as `session.events` leaves it). A machine that has the launch no more, or whose engine host can't give its
   * content, is answered null, on which the window opens the session again, and what is held here of the launch goes.
   */
  async function content(link: RemoteLink, fields: Fields): Promise<CommandResult<CommandName>> {
    const app = String(fields.appSessionId);
    const lost = lossOf(laneNow(link, app)?.session, fields);
    const maxBytes = Math.min(Number(fields.maxBytes), HISTORY_PAGE_BYTES);
    const answer = await readHistory(link, app, () => dispatchOverLink(inTurn(link, () => shown(link.machine, app), 'bulk' /* RW7: as older history is, on screen too */), 'session.content', { ...fields, maxBytes }), false);
    const refusal = answer.ok ? null : (answer.error.issues as { refusal?: unknown } | undefined)?.refusal;
    const gone = answer.ok ? (answer.value as CommandOutput<'session.content'>).page === null : answer.error.code === 'unknown_command' || refusal === 'not-offered';
    if (!gone) return answer;
    lost?.();
    return { ok: true, value: { page: null } };
  }

  /**
   * RW10 G13: the page of a launch before what a window holds of it, from its machine, with the app's own rows of its
   * time. Null, as `content` is, of a launch or a build that is gone there: the window opens the session again.
   */
  async function earlier(link: RemoteLink, fields: Fields): Promise<CommandResult<CommandName>> {
    const app = String(fields.appSessionId);
    const turn = inTurn(link, () => shown(link.machine, app), 'bulk');
    const session = laneNow(link, app)?.session;
    const lost = lossOf(session, fields);
    const rows = session?.olderRows(async () => {
      const read = await dispatchOverLink(turn, 'session.appEvents', { appSessionId: app });
      return read.ok ? (read.value as CommandOutput<'session.appEvents'>).events : null;
    });
    const answer = await withOlderRows(
      readHistory(link, app, () => dispatchOverLink(turn, 'session.earlier', { ...fields, maxBytes: Math.min(Number(fields.maxBytes), HISTORY_PAGE_BYTES) }), false),
      rows ?? Promise.resolve(null),
    );
    const refusal = answer.ok ? null : (answer.error.issues as { refusal?: unknown } | undefined)?.refusal;
    const gone = answer.ok ? (answer.value as CommandOutput<'session.earlier'>).page === null : answer.error.code === 'unknown_command' || refusal === 'not-offered';
    if (!gone) return answer;
    lost?.();
    return { ok: true, value: { page: null } };
  }

  /** RW5: the newest of a transcript as it was kept, until its machine answers; a window that comes back asks before its tab is open here, too. */
  function keptHistory(link: RemoteLink, app: string): ReadHistory | null {
    const lane = laneNow(link, app);
    const kept = lane !== undefined ? lane.session.keptHistory : ((keptB?.look(link, app) as KeptApp | null | undefined)?.history ?? null);
    if (kept !== null && lane === undefined) readElsewhere.add(`${link.machine}/${app}`);
    else if (kept !== null) lane?.session.readElsewhere();
    return kept;
  }

  /** RW5: the newest of what an opening leaves light: a window's step of it, unless it asks for less. */
  function recentContent(link: RemoteLink, app: string, maxBytes = CONTENT_STEP): () => Promise<CommandResult<CommandName>> { // hoisted: a session shown as this adapter is made opens before this line
    return askOverLink(inTurn(link, () => shown(link.machine, app), 'bulk'), 'session.recentContent', { appSessionId: app, maxBytes: Math.min(maxBytes, HISTORY_PAGE_BYTES) });
  }

  async function run(link: RemoteLink, name: CommandName, fields: Fields, ctx: MainContext): Promise<CommandResult<CommandName>> {
    if (SHEET_OVER_LINK.has(name)) return sheets.dispatch(link, name, fields); // C6.2: its own gate, before REMOTE_NEEDS' refusal below
    const deadline = now() + timing.sendPendingMs;
    if (needsProjectActs(name, fields)) {
      const peers = link.peerCapabilities();
      if (peers === null) return failure('host_unavailable', `${name}: machine ${link.name} is not reachable`);
      if (!peers.includes(PROJECT_ACTS_CAPABILITY)) return refusalError(name, link.name, { code: 'not-offered' });
      // only on the channel checked: one that ends fails it `offline`, never carried to the next channel's peer unchecked
      if (PROJECT_CALLS.has(name)) return callOverLink(link, name, fields, { oneChannel: true });
    }
    // board 951 (perf-under-load M14): the keystroke's speculative acquisition only to an endpoint that reads the field; an
    // older one would refuse it as malformed, so nothing goes to it and the keystroke asks nothing of that machine
    if (name === 'session.acquire' && isSpeculativeAcquire(fields)) {
      const peers = link.peerCapabilities();
      if (peers === null) return failure('host_unavailable', `${name}: machine ${link.name} is not reachable`);
      if (!peers.includes(SPECULATIVE_ACQUIRE_CAPABILITY)) return refusalError(name, link.name, { code: 'not-offered' });
    }
    if (folders.handles(name)) return folders.dispatch(link, name, fields, ctx.client); // RW9 F1: with its own gate
    if (outside.handles(name)) return outside.dispatch(link, name, fields, ctx.client); // the UX wave (U6f): its own module's
    const needs = offeredBy(name, fields);
    if (needs !== undefined) {
      const peers = link.peerCapabilities();
      if (peers !== null && !peers.includes(needs)) return refusalResult(name, link.name, 'not-offered');
      if (name === 'history.window' || name === 'history.find' || name === 'history.result') return peers === null ? failure('host_unavailable', `${name}: machine ${link.name} is not reachable`) : callOverLink(inTurn(link, () => true, 'bulk'), name, fields, { oneChannel: true });
      if (name === 'session.history.append') return peers === null ? failure('host_unavailable', `${name}: machine ${link.name} is not reachable`) : machineAct(link, name, fields, deadline, { atOnce: true });
      if (SESSION_CALLS.has(name)) return peers === null ? failure('host_unavailable', `${name}: machine ${link.name} is not reachable`) : callOverLink(link, name, fields, { oneChannel: true });
      if (GIT_READ_CALLS.has(name)) {
        if (peers === null) return failure('host_unavailable', `${name}: machine ${link.name} is not reachable`);
        return callOverLink(link, name, fields, { oneChannel: true, ...(ctx.session !== undefined && { session: { lane: 'B' as const, id: ctx.session } }) });
      }
    }
    if (isSpaceWrite(name)) return answered(link, name, pending => artifacts.dispatch(link, name, fields, ctx.client, pending));
    if (artifacts.handles(name)) return artifacts.dispatch(link, name, fields, ctx.client); // P5 O7 M5a; M5b: the window a document opens in
    if (PTY_NAMES.has(name)) return ptys.dispatch(link, name, fields);
    if (WATCH_COMMANDS.has(name)) return checkout.dispatch(link, name, fields, ctx);
    if (name === 'files.upload') return upload(link, fields);
    // the tab it is made from (the envelope's session), and the page asking: an answer to a page gone isn't taken
    if (name === 'session.spawn') return spawns.spawn(link, fields, ctx.session, ctx.client);
    if (name === 'session.fates.follow') return { ok: true, value: undefined };
    if (name === 'attention.request') return attention.terminalRequest(link.machine, String(fields.appSessionId), String(fields.requestId)) ?? dispatchOverLink(link, 'session.pendingRequest', { appSessionId: fields.appSessionId, requestId: fields.requestId });
    if (name === 'engine.models') return models(link, fields);
    if (name === 'files.read' && fields.named === true) return outside.read(link, fields, ctx.client); // the UX wave (U6f): a keyed read
    if (name === 'files.read') return readFileInPages(link, fields, deps.log); // an answer past the channel, in ranged reads
    if (name === 'session.events') {
      const app = String(fields.appSessionId);
      // RW5: the newest window of one no engine host runs, which is what a tab that comes back to it reads
      const newest = fields.before === undefined && fields.seek === undefined && fields.agentId === undefined && fields.afterSeq == null;
      const kept = newest ? keptHistory(link, app) : null;
      if (kept !== null) return { ok: true, value: kept.events! };
      const opened = fields.before === undefined && fields.seek === undefined ? opens.get(`${link.machine}/${app}`) : undefined; // M5: the open's history read
      opened?.asked();
      let bytes = 0; // RW5
      const read = () =>
        readEventsInPages(link, fields, {
          first: () => shown(link.machine, app),
          older: fields.before !== undefined || fields.seek !== undefined,
          budget: peerLists(link, 'rl2.events-budget'), // P5 O7 M4: the architect's ruling, the field only to a peer that reads it
          launch: () => lanesOf(link).get(app)?.session.state.launch ?? null,
          gap: (launchId, at) => deps.emit(link.machine, 'remote.gap', { appSessionId: app as EventPayload<'remote.gap'>['appSessionId'], launchId, at }),
          tooLarge: (window) => deps.emit(link.machine, 'remote.historyTooLarge', { appSessionId: app as EventPayload<'remote.historyTooLarge'>['appSessionId'], window }),
          carried: (sent) => void (bytes += sent),
          log: deps.log,
        });
      const lost = laneNow(link, app)?.session.lossOf();
      const answer = await readHistory(link, app, read, fields.before === undefined && fields.seek === undefined);
      if (answer.ok) {
        const value = answer.value as CommandOutput<'session.events'>;
        opened?.rows();
        if (newest && value.lastSeq === 0) laneNow(link, app)?.session.read({ events: value, bytes });
      }
      // RW5: the window starts over from the launch held here, whose own cursor is the engine host's run that is gone
      else if (fields.before !== undefined && answer.error.message.includes(UNKNOWN_CURSOR)) lost?.();
      return answer;
    }
    if (name === 'session.open') {
      const app = String(fields.appSessionId);
      opens.get(`${link.machine}/${app}`)?.asked();
      const lane = await laneOpened(link, app);
      if (lane === undefined) readElsewhere.add(`${link.machine}/${app}`);
      const opened = (await lane?.session.open()) ?? false;
      if (opened) opens.get(`${link.machine}/${app}`)?.rows();
      return { ok: true, value: { opened } };
    }
    if (name === 'session.content') return content(link, fields);
    if (name === 'session.earlier') return earlier(link, fields);
    if (name === 'session.recentContent') {
      const [app, maxBytes] = [String(fields.appSessionId), Number(fields.maxBytes)];
      return (maxBytes >= CONTENT_STEP ? laneNow(link, app)?.session.recent() : null) ?? recentContent(link, app, maxBytes)();
    }
    if (name === 'session.appEvents') {
      const app = String(fields.appSessionId);
      const kept = keptHistory(link, app); // RW5
      if (kept !== null) return { ok: true, value: kept.app ?? { events: [] } };
      const answer = await readHistory(link, app, () => dispatchOverLink(inTurn(link, () => shown(link.machine, app)), name, fields), true); // RW4: asked beside its history, in the same turn
      if (answer.ok) laneNow(link, app)?.session.read({ app: answer.value as CommandOutput<'session.appEvents'> });
      return answer;
    }
    // Consent is a machine-admin act, but the server comes from this launch. Keep the pin through the browser round trip.
    if (name === 'connectors.signInDynamicServer') {
      const pressed = laneNow(link, String(fields.appSessionId))?.session.context();
      if (!pressed || ctx.shown?.launch == null) return failure('internal', notPressedWords(name, ENDED_SINCE(link.name)), { refusal: 'not-live' });
      if (pressed.launchId !== ctx.shown.launch) return startedAgain(link, name);
      if (pressed.engineSessionId !== ctx.shown.conversation) return failure('internal', notPressedWords(name, wakingWords('moved', link.name)), { refusal: 'moved' });
      return connectors.dispatch(link, name, { ...fields, pressed }, ctx.client);
    }
    if (connectors.handles(name)) return connectors.dispatch(link, name, fields, ctx.client); // P5 O7 M5c
    if (MACHINE_CALLS.has(name)) return callOverLink(link, name, fields); // P5 O7 M9: the remote setup's two reads
    if (TARGETED_CALLS.has(name)) return targeted(link, name, fields, ctx); // P5 O7 M8
    if (name === 'session.delete' || name === 'session.worktree.remove') return answered(link, name, (pending) => machineAct(link, name, fields, deadline, { atOnce: true, pending, answerMs: budgetedMs(link.budgets, name) ?? 0 }));
    if (BUDGETED_ACTS.has(name)) return machineAct(link, name, fields, deadline, { answerMs: budgetedMs(link.budgets, name) ?? 0 });
    if (name === 'files.write') return save(link, name, fields);
    if (name === 'side.screenshot.preview') return previewHere(fields as CommandInput<'side.screenshot.preview'>, deps.pictures ?? null);
    if (name === 'side.thread.open') { // RW10 G10: one operation, on the channel it was pressed on or not at all
      const offline = () => outcomeAsResult(name, link.name, { state: 'refused', reason: 'offline' });
      if (link.peerCapabilities() === null) return offline();
      return answered(link, name, (pending) =>
        onThisChannel(link, async (held) => {
          const there = await threadForThere(fields as CommandInput<'side.thread.open'>, deps.pictures ?? null);
          if (!there.ok) return there;
          return held() ? machineAct(link, name, there.input, deadline, { pending, atOnce: true }) : offline();
        }, offline));
    }
    if (name === 'session.acquire') return acquire(link, fields, ctx.shown, deadline, ctx.pressedAt); // RW10 G2
    if (name !== 'session.addDirectory' && name !== 'mods.setSessionOverride' && MACHINE_ACTS.has(name)) return machineAct(link, name, fields, deadline);
    const lane = lanesOf(link).get(String(fields.appSessionId));
    if (name === 'session.answer' && (!lane?.open || !lane.session.state.status)) {
      return engineAct(link, null, name, fields, Math.min(deadline, now() + PRESSED_WAITS_MS), { client: ctx.client });
    }
    if (lane === undefined || !lane.open) return failure('internal', `${name}: ${NOT_OPEN}`, { refusal: 'not-open' });
    if (SENDS.has(name)) return send(link, lane, name, fields, ctx.attempt, ctx.shown);
    if (name === 'session.interrupt' || name === 'session.tellAgent' || name === 'mods.setSessionOverride' || name === 'session.addDirectory' || needs === COMPOSER_ACTS_CAPABILITY) return answered(link, name, (pending) => engineAct(link, lane, name, fields, deadline, { pending, client: ctx.client, shown: ctx.shown, pressedAt: ctx.pressedAt }));
    return engineAct(link, lane, name, fields, deadline, { client: ctx.client, shown: ctx.shown, pressedAt: ctx.pressedAt });
  }

  return {
    records: () =>
      [...machines.entries()].flatMap(([machine, held]) =>
        [...held.lanes.entries()].flatMap(([app, lane]) => {
          const record = lane.session.state.record;
          return record === null ? [] : [{ machine, appSessionId: app, engineSessionId: record.engineSessionId ?? null, continuedFrom: record.continuedFrom ?? [] }];
        }),
      ),
    conversation: (machine, app) => machines.get(machine)?.lanes.get(app)?.session.context()?.engineSessionId ?? null,
    onRecords: (listener) => {
      recordListeners.add(listener);
      return () => void recordListeners.delete(listener);
    },
    handles: (name) => name === 'side.screenshot.preview' || name === 'history.window' || name === 'history.find' || name === 'history.result' || ENGINE_HOST_ACTS.has(name) || MACHINE_ACTS.has(name) || PROJECT_CALLS.has(name) || SESSION_CALLS.has(name) || GIT_READ_CALLS.has(name) || MACHINE_CALLS.has(name) || SUBSTITUTES.has(name) || PAGED_READS.has(name) || LAUNCH_READS.has(name) || name === 'session.appEvents' || TARGETED_CALLS.has(name) || WATCH_COMMANDS.has(name) || PTY_NAMES.has(name) || artifacts.handles(name) || SHEET_OVER_LINK.has(name) || folders.handles(name),
    async dispatch(link, name, input, ctx) {
      try {
        return await run(link, name, record(input) ?? {}, ctx);
      } catch (error) {
        deps.log(`lane B: ${name} for ${link.name} failed: ${(error as Error).message}`);
        return failure('internal', (error as Error).message);
      }
    },
    outcome: (act) => ends.get(act) ?? Promise.resolve(lostOutcome()),
    refresh: () => {
      interest.refresh();
      terminals.refresh();
      deps.kept?.refresh(); // RW5
      attention.rowsChanged(); // C6.2 (Z9): the org's rows moved, so the machines' sheet items are placed again
    },
    forward: {
      open: async (input) => {
        try {
          return await forwards.open(input);
        } catch (error) {
          deps.log(`lane B: remote.forward.open of port ${input.port} on ${input.machine} failed: ${(error as Error).message}`);
          return failure('internal', (error as Error).message) as CommandResult<'remote.forward.open'>;
        }
      },
      close: async (input) => (forwards.close(input), { ok: true, value: undefined }),
      grant: async (input) => {
        try {
          return await forwards.grant(input);
        } catch (error) {
          deps.log(`lane B: opening port ${input.port} on ${input.machine} failed: ${(error as Error).message}`);
          return failure('internal', (error as Error).message);
        }
      },
      granted: (machine, port) => forwards.granted(machine, port),
      connect: (machine, port, near, opened) => forwards.connect(machine, port, near, opened),
      release: (machine, port) => forwards.release(machine, port),
      refusal: (machine, port) => forwards.refusal(machine, port),
    },
    spawnsKept: () => spawns.kept(),
    chooserRead(machine, read, startedAt, answeredAt) {
      chooser(deps.remote(machine)?.name ?? machine, read, startedAt, answeredAt);
    },
    artifacts: {
      openCopy: (input, client) => artifacts.openCopy('appSessionId' in input.source ? { ...input, source: { ...input.source, appSessionId: terminals.machineId(input.machine as MachineRef, input.source.appSessionId) } } : input, client),
      files: (machine) => artifacts.files(machine),
      scheme: artifacts.scheme,
      assets: (machine) => artifacts.assets(machine),
      copyInto: (machine, source, ...rest) => artifacts.copyInto(machine, 'binding' in source ? source : { ...source, appSessionId: terminals.machineId(machine, source.appSessionId) }, ...rest),
    },
    attention: { machines: () => attention.machines(), machine: (machine) => attention.machine(machine), onChange: (listener) => attention.onChange(listener), sayAgain: () => attention.sayAgain(), join: (waits) => attention.join(waits), terminalRequest: (...request) => attention.terminalRequest(...request) },
    summaries: { of: (machine, app) => summaries.of(machine, app), onChange: (listener) => summaries.onChange(listener), sayAgain: () => summaries.sayAgain() },
    sheetWords: { names: (machine, session) => sheets.names(machine, session), words: (machine) => sheets.words(machine), onWords: (listener) => sheets.onWords(listener) },
    replay(machine, app) {
      const lane = machines.get(machine)?.lanes.get(app);
      if (lane?.open === true) lane.session.replay();
      attention.replay(machine, app); // fix waves 1, 5: the feed's items, which the stream's replay leaves out while it is fed
    },
    terminals,
    stop() {
      interest.stop();
      terminals.stop();
      offRemote();
      checkout.stop();
      folders.stop();
      attention.stop();
      summaries.stop();
      sheets.stop(); // C6.2
      spawns.stop();
      ptys.stop();
      forwards.stop();
      artifacts.stop();
      connectors.stop(); // P5 O7 M5c
      windows.stop();
      port.stop();
      for (const { lanes, off } of machines.values()) {
        off();
        for (const lane of lanes.values()) lane.session.stop();
      }
      machines.clear();
      follows.clear();
    },
  };
}
